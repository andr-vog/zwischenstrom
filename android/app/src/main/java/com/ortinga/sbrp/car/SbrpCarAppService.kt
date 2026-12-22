package com.ortinga.sbrp.car

import android.content.Intent
import android.content.pm.ApplicationInfo
import androidx.car.app.CarAppService
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.validation.HostValidator

class SbrpCarAppService : CarAppService() {

    override fun createHostValidator(): HostValidator {
        // Debug builds also accept the Desktop Head Unit and other test hosts.
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            return HostValidator.ALLOW_ALL_HOSTS_VALIDATOR
        }
        // Release: only the Android Auto / Automotive hosts signed by Google.
        return HostValidator.Builder(applicationContext)
            .addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample)
            .build()
    }

    override fun onCreateSession(): Session {
        return object : Session() {
            override fun onCreateScreen(intent: Intent): Screen {
                return SbrpNavigationScreen(carContext)
            }
        }
    }
}
