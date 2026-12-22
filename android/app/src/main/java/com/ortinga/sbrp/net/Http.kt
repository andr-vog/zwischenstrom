package com.ortinga.sbrp.net

import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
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

/**
 * Sends the Nightscout access token in the `api-secret` header, where Nightscout looks it up
 * as an access token, instead of in the URL (URLs end up in proxy and server logs).
 * Older servers that do not accept it there answer 401: the request is repeated once with
 * `token=` in the query and later requests go that way directly. A 401 means nothing was
 * stored, so repeating a POST is safe.
 */
object NightscoutAuth {
    @Volatile
    private var headerRejected = false

    internal fun resetForTest() {
        headerRejected = false
    }

    fun execute(
        http: OkHttpClient,
        url: String,
        token: String,
        build: (Request.Builder) -> Request.Builder,
    ): Response {
        if (token.isBlank()) return http.newCall(build(Request.Builder().url(url)).build()).execute()
        if (!headerRejected) {
            val res = http.newCall(build(Request.Builder().url(url)).header("api-secret", token).build()).execute()
            if (res.code != 401) return res
            res.close()
            headerRejected = true
        }
        val withQuery = url.toHttpUrl().newBuilder().addQueryParameter("token", token).build()
        return http.newCall(build(Request.Builder().url(withQuery)).build()).execute()
    }
}
