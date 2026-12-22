package com.ortinga.sbrp.obd

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.ortinga.sbrp.model.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Shared singleton managing the active BLE OBD2 connection (MeatPi WiCAN Pro / OBDLink CX)
 * across the phone companion UI and Android Auto navigation screen.
 */
object ObdRepository {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _reading = MutableStateFlow<ObdTelemetryReading?>(null)
    val reading: StateFlow<ObdTelemetryReading?> = _reading

    private val _connected = MutableStateFlow(false)
    val connected: StateFlow<Boolean> = _connected

    private val _statusText = MutableStateFlow("Getrennt")
    val statusText: StateFlow<String> = _statusText

    @Volatile
    private var client: BleObd2Client? = null

    private fun ensureClient(context: Context): BleObd2Client {
        client?.let { return it }
        val created = BleObd2Client(context.applicationContext)
        client = created
        scope.launch {
            created.reading.collect { r ->
                if (r != null) {
                    _reading.value = r
                }
            }
        }
        scope.launch {
            created.connected.collect { isConn ->
                _connected.value = isConn
                _statusText.value = if (isConn) "Verbunden (BLE OBD2)" else "Getrennt"
            }
        }
        return created
    }

    fun hasBluetoothConnectPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH_CONNECT,
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    /**
     * Connects to a bonded (paired) BLE OBD2 adapter matching [AppPreferences.obdDeviceQuery]
     * by MAC address or device name substring (e.g. "WiCAN", "OBDLink").
     */
    @SuppressLint("MissingPermission")
    fun connectConfigured(context: Context, prefs: AppPreferences): Boolean {
        if (!hasBluetoothConnectPermission(context)) {
            _statusText.value = "Bluetooth-Berechtigung fehlt"
            return false
        }
        val query = prefs.obdDeviceQuery.trim()
        if (query.isBlank()) {
            _statusText.value = "Kein OBD2-Gerätename konfiguriert"
            return false
        }
        val manager = context.applicationContext.getSystemService(BluetoothManager::class.java)
        val adapter = manager?.adapter
        if (adapter == null || !adapter.isEnabled) {
            _statusText.value = "Bluetooth ist deaktiviert"
            return false
        }

        val bonded = adapter.bondedDevices.orEmpty()
        val match = bonded.firstOrNull { dev ->
            dev.address.equals(query, ignoreCase = true) ||
                (dev.name?.contains(query, ignoreCase = true) == true)
        }
        if (match == null) {
            _statusText.value = "Gekoppeltes Gerät „$query“ nicht gefunden"
            return false
        }

        val obd = ensureClient(context)
        // autoConnect keeps waiting for the adapter; starting over would cancel that.
        if (obd.isConnecting) return true
        _statusText.value = "Verbinde mit ${match.name ?: match.address}..."
        obd.connect(match)
        return true
    }

    fun requestPoll() {
        if (_connected.value) {
            client?.requestMebPoll()
        }
    }

    fun disconnect() {
        client?.disconnect()
        _connected.value = false
        _statusText.value = "Getrennt"
    }

    /** Publishes a simulated MEB telemetry frame for couch testing before car delivery. */
    fun publishSimulated(socPct: Int, batteryTempC: Double?) {
        _reading.value = ObdTelemetryReading(
            socPct = socPct.coerceIn(0, 100),
            batteryTempC = batteryTempC,
            timestampMs = System.currentTimeMillis(),
        )
        _statusText.value = "Test-OBD aktiv"
    }
}
