package com.ortinga.sbrp.net

import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** One HTTP client (connection pool, dispatcher) for the whole app. */
object Http {
    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    /** Same pool and dispatcher, other timeouts. */
    fun withTimeouts(connectSeconds: Long, readSeconds: Long): OkHttpClient =
        client.newBuilder()
            .connectTimeout(connectSeconds, TimeUnit.SECONDS)
            .readTimeout(readSeconds, TimeUnit.SECONDS)
            .build()

    /** Base URL without trailing slash when it uses https (or http on this device), else null. */
    fun secureBaseUrl(raw: String): String? {
        val base = raw.trim().trimEnd('/')
        if (base.isBlank()) return null
        val isHttps = base.startsWith("https://", ignoreCase = true)
        val isLocalDev = base.startsWith("http://localhost", ignoreCase = true) ||
            base.startsWith("http://127.0.0.1", ignoreCase = true)
        return if (isHttps || isLocalDev) base else null
    }
}
