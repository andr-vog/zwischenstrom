package com.ortinga.sbrp.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HttpTest {
    @Test
    fun onlySecureBaseUrls() {
        assertEquals("https://drive.example", Http.secureBaseUrl(" https://drive.example/ "))
        assertEquals("http://localhost:8787", Http.secureBaseUrl("http://localhost:8787"))
        assertNull(Http.secureBaseUrl("http://drive.example"))
        assertNull(Http.secureBaseUrl(""))
    }
}
