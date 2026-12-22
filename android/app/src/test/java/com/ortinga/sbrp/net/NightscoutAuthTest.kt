package com.ortinga.sbrp.net

import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class NightscoutAuthTest {
    private val seen = mutableListOf<Request>()

    private fun client(acceptHeader: Boolean) = OkHttpClient.Builder()
        .addInterceptor(Interceptor { chain ->
            val req = chain.request()
            seen += req
            val ok = req.url.queryParameter("token") != null ||
                (acceptHeader && req.header("api-secret") != null)
            Response.Builder()
                .request(req)
                .protocol(Protocol.HTTP_1_1)
                .code(if (ok) 200 else 401)
                .message(if (ok) "OK" else "Unauthorized")
                .body("[]".toResponseBody())
                .build()
        })
        .build()

    @Before
    fun reset() {
        NightscoutAuth.resetForTest()
        seen.clear()
    }

    @Test
    fun sendsTokenInHeaderNotUrl() {
        val res = NightscoutAuth.execute(client(acceptHeader = true), "https://ns.example/api/v1/entries.json?count=2", "app-123") { it.get() }
        res.close()
        assertEquals(200, res.code)
        assertEquals(1, seen.size)
        assertEquals("app-123", seen[0].header("api-secret"))
        assertNull(seen[0].url.queryParameter("token"))
    }

    @Test
    fun fallsBackToQueryOnceForOldServers() {
        val http = client(acceptHeader = false)
        NightscoutAuth.execute(http, "https://ns.example/api/v1/entries.json?count=2", "app-123") { it.get() }.close()
        assertEquals(2, seen.size)
        assertEquals("app-123", seen[1].url.queryParameter("token"))
        assertEquals("2", seen[1].url.queryParameter("count"))
        // Later requests skip the rejected header attempt.
        NightscoutAuth.execute(http, "https://ns.example/api/v1/treatments", "app-123") { it.get() }.close()
        assertEquals(3, seen.size)
        assertNull(seen[2].header("api-secret"))
    }

    @Test
    fun noTokenNoAuth() {
        NightscoutAuth.execute(client(acceptHeader = true), "https://ns.example/api/v1/entries.json", "") { it.get() }.close()
        assertEquals(1, seen.size)
        assertNull(seen[0].header("api-secret"))
        assertFalse(seen[0].url.toString().contains("token"))
    }

    @Test
    fun onlySecureBaseUrls() {
        assertEquals("https://ns.example", Http.secureBaseUrl(" https://ns.example/ "))
        assertEquals("http://localhost:1337", Http.secureBaseUrl("http://localhost:1337"))
        assertNull(Http.secureBaseUrl("http://ns.example"))
        assertNull(Http.secureBaseUrl(""))
    }
}
