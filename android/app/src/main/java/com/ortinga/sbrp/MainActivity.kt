package com.ortinga.sbrp

import androidx.compose.ui.text.input.PasswordVisualTransformation
import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.ortinga.sbrp.model.AppPreferences
import com.ortinga.sbrp.obd.ObdRepository
import com.ortinga.sbrp.route.SbrpApiClient
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Android 16 enforces edge-to-edge; the UI is always dark, so use light system bar icons.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        val prefs = AppPreferences(this)

        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    CompanionSetupScreen(prefs)
                }
            }
        }
    }
}

@Composable
private fun CompanionSetupScreen(prefs: AppPreferences) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val obdReading by ObdRepository.reading.collectAsState()
    val obdConnected by ObdRepository.connected.collectAsState()
    val obdStatus by ObdRepository.statusText.collectAsState()

    var backendUrl by remember { mutableStateOf(prefs.backendUrl) }
    var cfClientId by remember { mutableStateOf(prefs.cfAccessClientId) }
    var cfClientSecret by remember { mutableStateOf(prefs.cfAccessClientSecret) }
    var apiToken by remember { mutableStateOf(prefs.apiToken) }
    var cockpitSync by remember { mutableStateOf(prefs.cockpitHudSyncEnabled) }
    var dynamicAutoReplan by remember { mutableStateOf(prefs.dynamicAutoReplanEnabled) }
    var obdDeviceQuery by remember { mutableStateOf(prefs.obdDeviceQuery) }
    var obdAutoConnect by remember { mutableStateOf(prefs.obdAutoConnect) }
    var statusMessage by remember { mutableStateOf("") }

    val btPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            prefs.obdDeviceQuery = obdDeviceQuery
            ObdRepository.connectConfigured(context, prefs)
        } else {
            statusMessage = "Bluetooth-Berechtigung wurde abgelehnt."
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Zwischenstrom",
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
        )
        Text(
            text = "Begleit-App für Android Auto (Zwischenstrom EV-Planung)",
            style = MaterialTheme.typography.bodySmall,
        )

        LocationPermissionCard()

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("BLE OBD2 (WiCAN Pro / OBDLink CX)", fontWeight = FontWeight.SemiBold)
                Text(
                    text = if (obdReading != null) {
                        val tempStr = obdReading!!.batteryTempC?.let { String.format(" • HV-Akku %.1f °C", it) } ?: ""
                        "Status: $obdStatus • Live SoC ${obdReading!!.socPct}%$tempStr"
                    } else {
                        "Status: $obdStatus"
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
                OutlinedTextField(
                    value = obdDeviceQuery,
                    onValueChange = { obdDeviceQuery = it },
                    label = { Text("Gekoppelter Adapter (Name oder MAC)") },
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Bei Android Auto automatisch verbinden")
                    Switch(checked = obdAutoConnect, onCheckedChange = { obdAutoConnect = it })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = {
                        prefs.obdDeviceQuery = obdDeviceQuery
                        if (obdConnected) {
                            ObdRepository.disconnect()
                        } else if (
                            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                            !ObdRepository.hasBluetoothConnectPermission(context)
                        ) {
                            btPermissionLauncher.launch(Manifest.permission.BLUETOOTH_CONNECT)
                        } else {
                            ObdRepository.connectConfigured(context, prefs)
                        }
                    }) {
                        Text(if (obdConnected) "Trennen" else "Verbinden")
                    }
                    OutlinedButton(onClick = {
                        ObdRepository.publishSimulated(socPct = 78, batteryTempC = 4.0)
                        scope.launch {
                            val ok = SbrpApiClient(prefs).pushTelemetry(78, null, null, 4.0)
                            statusMessage = if (ok) {
                                "Test-OBD (78 %, 4 °C) an Server gesendet!"
                            } else {
                                "Test-OBD lokal gesetzt (Server-Upload fehlgeschlagen)."
                            }
                        }
                    }) {
                        Text("Test: 78% / 4°C")
                    }
                }
            }
        }

        OutlinedTextField(
            value = backendUrl,
            onValueChange = { backendUrl = it },
            label = { Text("Zwischenstrom Backend URL (z. B. https://drive.example.com)") },
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = cfClientId,
            onValueChange = { cfClientId = it },
            label = { Text("Cloudflare Access Client ID (optional)") },
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = cfClientSecret,
            onValueChange = { cfClientSecret = it },
            label = { Text("Cloudflare Access Client Secret (optional)") },
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = apiToken,
            onValueChange = { apiToken = it },
            label = { Text("Zwischenstrom API-Token (optional, Server: API_TOKEN)") },
            visualTransformation = PasswordVisualTransformation(),
            modifier = Modifier.fillMaxWidth(),
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Cockpit- / HUD-Sync (experimentell)")
            Switch(checked = cockpitSync, onCheckedChange = { cockpitSync = it })
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                Text("Dynamische Lade-Umplanung im Auto")
                Text(
                    "Plant Ladestopps automatisch um, wenn Live-SoC vom Plan abweicht",
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            Switch(checked = dynamicAutoReplan, onCheckedChange = { dynamicAutoReplan = it })
        }

        Button(
            onClick = {
                prefs.backendUrl = backendUrl
                prefs.cfAccessClientId = cfClientId
                prefs.cfAccessClientSecret = cfClientSecret
                prefs.apiToken = apiToken
                prefs.cockpitHudSyncEnabled = cockpitSync
                prefs.dynamicAutoReplanEnabled = dynamicAutoReplan
                prefs.obdDeviceQuery = obdDeviceQuery
                prefs.obdAutoConnect = obdAutoConnect
                statusMessage = "Gespeichert!"
            },
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("Einstellungen speichern")
        }

        if (statusMessage.isNotBlank()) {
            Text(text = statusMessage, style = MaterialTheme.typography.bodyMedium)
        }

        Spacer(Modifier.height(24.dp))
    }
}

private fun hasLocationPermission(context: Context, permission: String): Boolean =
    ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

/**
 * Asks for the location permission the car screen needs. Android Auto shares it with this app,
 * but cannot show the request itself while driving.
 */
@Composable
private fun LocationPermissionCard() {
    val context = LocalContext.current
    var hasFine by remember {
        mutableStateOf(hasLocationPermission(context, Manifest.permission.ACCESS_FINE_LOCATION))
    }
    var hasCoarse by remember {
        mutableStateOf(hasLocationPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION))
    }
    var denied by remember { mutableStateOf(false) }

    val launcher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        hasFine = hasLocationPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
        hasCoarse = hasLocationPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
        denied = !hasFine
    }
    // Returning from the system settings may have changed the permission.
    val settingsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) {
        hasFine = hasLocationPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
        hasCoarse = hasLocationPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
    }

    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Standort für die Navigation", fontWeight = FontWeight.SemiBold)
            Text(
                text = when {
                    hasFine -> "Erlaubt: Restdistanz und nächster Ladestopp werden per GPS aktualisiert."
                    hasCoarse -> "Nur ungefährer Standort erlaubt. Für die Navigation bitte „Genau“ wählen."
                    else -> "Nicht erlaubt: Restdistanz und nächster Ladestopp werden im Auto nicht per GPS aktualisiert."
                },
                style = MaterialTheme.typography.bodySmall,
            )
            if (!hasFine) {
                Button(onClick = {
                    launcher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION,
                        ),
                    )
                }) {
                    Text("Standort erlauben")
                }
                // After repeated denial Android no longer shows the dialog.
                if (denied) {
                    OutlinedButton(onClick = {
                        settingsLauncher.launch(
                            Intent(
                                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.fromParts("package", context.packageName, null),
                            ),
                        )
                    }) {
                        Text("App-Einstellungen öffnen")
                    }
                }
            }
        }
    }
}
