package com.ortinga.sbrp.obd

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.util.ArrayDeque
import java.util.UUID

data class ObdTelemetryReading(
    val socPct: Int,
    val batteryTempC: Double? = null,
    val timestampMs: Long = System.currentTimeMillis(),
) {
    fun ageMinutes(nowMs: Long = System.currentTimeMillis()): Int =
        ((nowMs - timestampMs).coerceAtLeast(0L) / 60_000L).toInt()
}

/**
 * Direct BLE OBD2 Client for MeatPi WiCAN Pro & OBDLink CX (ELM327-compatible BLE GATT).
 * Reads VW ID.3 (MEB) UDS PIDs from Battery Management ECU (7E5 / 7ED):
 *  - Display SoC:      22 02 8C  -> byte * 0.5 (%)
 *  - HV Battery Temp:  22 1E 3B  -> (byteA * 256 + byteB) / 64.0 - 50.0 (°C)
 */
class BleObd2Client(private val context: Context) {

    companion object {
        // Standard BLE UART / ELM327 GATT UUIDs supported by WiCAN Pro & OBDLink CX
        val SERVICE_UUID: UUID = UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb")
        val WRITE_CHAR_UUID: UUID = UUID.fromString("0000fff2-0000-1000-8000-00805f9b34fb")
        val NOTIFY_CHAR_UUID: UUID = UUID.fromString("0000fff1-0000-1000-8000-00805f9b34fb")
        val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        /**
         * An ELM327 answers every command with a `>` prompt when it is ready for the next one.
         * ATZ (reset) takes about a second; a UDS request to the BMS well below that.
         */
        const val PROMPT_TIMEOUT_MS = 3_000L

        /** Parses a VW MEB UDS response for 22 02 8C (62 02 8C XX) into SoC % */
        fun parseMebDisplaySoc(rawHex: String): Int? {
            val clean = rawHex.replace("\\s+".toRegex(), "").uppercase()
            val idx = clean.indexOf("62028C")
            if (idx < 0 || clean.length < idx + 8) return null
            val rawByte = clean.substring(idx + 6, idx + 8).toIntOrNull(16) ?: return null
            return (rawByte * 0.5).toInt().coerceIn(0, 100)
        }

        /** Parses a VW MEB UDS response for 22 1E 3B (62 1E 3B XX YY) into HV Battery Temp °C */
        fun parseMebBatteryTempC(rawHex: String): Double? {
            val clean = rawHex.replace("\\s+".toRegex(), "").uppercase()
            val idx = clean.indexOf("621E3B")
            if (idx < 0 || clean.length < idx + 10) return null
            val hi = clean.substring(idx + 6, idx + 8).toIntOrNull(16) ?: return null
            val lo = clean.substring(idx + 8, idx + 10).toIntOrNull(16) ?: return null
            val tempC = ((hi * 256 + lo) / 64.0) - 50.0
            return if (tempC in -40.0..80.0) tempC else null
        }
    }

    private val _reading = MutableStateFlow<ObdTelemetryReading?>(null)
    val reading: StateFlow<ObdTelemetryReading?> = _reading

    private val _connected = MutableStateFlow(false)
    val connected: StateFlow<Boolean> = _connected

    private var gatt: BluetoothGatt? = null
    private var writeChar: BluetoothGattCharacteristic? = null
    private val rxBuffer = StringBuilder()
    private val writeQueue = ArrayDeque<String>()
    /** True from sending a command until its `>` prompt (or timeout). */
    private var writeInFlight = false
    private var commandSeq = 0
    private val timeouts = Handler(Looper.getMainLooper())

    /** A connection attempt is pending: autoConnect waits for the adapter to appear. */
    val isConnecting: Boolean
        get() = gatt != null && !_connected.value

    @SuppressLint("MissingPermission")
    fun connect(device: BluetoothDevice) {
        disconnect()
        gatt = device.connectGatt(context, true, object : BluetoothGattCallback() {
            override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    _connected.value = true
                    g.discoverServices()
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    synchronized(writeQueue) {
                        writeQueue.clear()
                        writeInFlight = false
                    }
                    _connected.value = false
                }
            }

            override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) return
                val svc = g.getService(SERVICE_UUID) ?: return
                writeChar = svc.getCharacteristic(WRITE_CHAR_UUID)
                val notifyChar = svc.getCharacteristic(NOTIFY_CHAR_UUID)
                var waitingForDescriptor = false
                if (notifyChar != null) {
                    g.setCharacteristicNotification(notifyChar, true)
                    val cccd = notifyChar.getDescriptor(CCCD_UUID)
                    if (cccd != null) {
                        waitingForDescriptor = writeCccdEnable(g, cccd)
                    }
                }
                queueInitAndFirstPoll(startImmediately = !waitingForDescriptor)
            }

            override fun onDescriptorWrite(
                g: BluetoothGatt,
                descriptor: BluetoothGattDescriptor,
                status: Int,
            ) {
                if (descriptor.uuid == CCCD_UUID) {
                    drainWriteQueue()
                }
            }

            override fun onCharacteristicWrite(
                g: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                status: Int,
            ) {
                // Success only means the bytes arrived; the next command waits for `>`.
                if (status != BluetoothGatt.GATT_SUCCESS) releaseCommand()
            }

            override fun onCharacteristicChanged(
                g: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                value: ByteArray,
            ) {
                handleChunk(value.toString(Charsets.UTF_8))
            }

            @Deprecated("Deprecated in Android 13+")
            @Suppress("DEPRECATION")
            override fun onCharacteristicChanged(
                g: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
            ) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    val chunk = characteristic.value?.toString(Charsets.UTF_8) ?: return
                    handleChunk(chunk)
                }
            }
        })
    }

    private fun queueInitAndFirstPoll(startImmediately: Boolean) {
        synchronized(writeQueue) {
            writeQueue.clear()
            writeInFlight = false
            // Initialize ELM327/WiCAN for VW MEB CAN 500kbps & BMS ECU 7E5
            writeQueue.addLast("ATZ")
            writeQueue.addLast("ATE0")
            writeQueue.addLast("ATSP6")
            writeQueue.addLast("ATSH7E5")
            writeQueue.addLast("22028C")
            writeQueue.addLast("221E3B")
        }
        if (startImmediately) {
            drainWriteQueue()
        }
    }

    fun requestMebPoll() {
        enqueueCommand("22028C") // Display SoC
        enqueueCommand("221E3B") // HV Battery Temperature
    }

    private fun handleChunk(chunk: String) {
        rxBuffer.append(chunk)
        if (rxBuffer.contains(">")) {
            val frame = rxBuffer.toString()
            rxBuffer.clear()
            handleResponseFrame(frame)
            releaseCommand()
        }
    }

    private fun handleResponseFrame(frame: String) {
        val soc = parseMebDisplaySoc(frame)
        val temp = parseMebBatteryTempC(frame)
        val prev = _reading.value
        if (soc != null || (temp != null && prev != null)) {
            _reading.value = ObdTelemetryReading(
                socPct = soc ?: prev?.socPct ?: return,
                batteryTempC = temp ?: prev?.batteryTempC,
            )
        }
    }

    private fun enqueueCommand(cmd: String) {
        synchronized(writeQueue) {
            if (writeQueue.size >= 12) return
            writeQueue.addLast(cmd)
        }
        drainWriteQueue()
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun writeCccdEnable(g: BluetoothGatt, cccd: BluetoothGattDescriptor): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) ==
                BluetoothStatusCodes.SUCCESS
        } else {
            cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            g.writeDescriptor(cccd)
        }
    }

    /** The adapter is ready (prompt, failed write or timeout): send the next command. */
    private fun releaseCommand() {
        synchronized(writeQueue) {
            writeInFlight = false
            commandSeq++
        }
        timeouts.removeCallbacksAndMessages(null)
        drainWriteQueue()
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun drainWriteQueue() {
        val cmd: String
        val seq: Int
        synchronized(writeQueue) {
            if (writeInFlight || writeQueue.isEmpty()) return
            cmd = writeQueue.removeFirst()
            writeInFlight = true
            seq = ++commandSeq
        }
        // No prompt in time (adapter busy or reply lost): drop the partial reply and go on.
        timeouts.postDelayed({
            val stale = synchronized(writeQueue) { writeInFlight && commandSeq == seq }
            if (stale) {
                rxBuffer.clear()
                releaseCommand()
            }
        }, PROMPT_TIMEOUT_MS)
        val ch = writeChar
        val g = gatt
        if (ch == null || g == null) {
            synchronized(writeQueue) { writeInFlight = false }
            timeouts.removeCallbacksAndMessages(null)
            return
        }
        val payload = "$cmd\r".toByteArray(Charsets.UTF_8)
        val started = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(ch, payload, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) ==
                BluetoothStatusCodes.SUCCESS
        } else {
            ch.value = payload
            g.writeCharacteristic(ch)
        }
        if (!started) releaseCommand()
    }

    @SuppressLint("MissingPermission")
    fun disconnect() {
        synchronized(writeQueue) {
            writeQueue.clear()
            writeInFlight = false
            commandSeq++
        }
        timeouts.removeCallbacksAndMessages(null)
        rxBuffer.clear()
        gatt?.close()
        gatt = null
        writeChar = null
        _connected.value = false
    }
}
