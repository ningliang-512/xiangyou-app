package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 审查 3/4：乐校通域名白名单 + 更新相对重定向。 */
class ReviewFixesTest {
    @Test fun lextongOfficialHostsAllowed() {
        assertEquals("https://v3-app.lxt6.cn", LextongClient.allowedBizHost("https://v3-app.lxt6.cn/"))
        assertEquals("https://topservice.lxt6.cn", LextongClient.allowedBizHost("https://topservice.lxt6.cn:443"))
    }
    @Test fun lextongForeignHostsRejected() {
        assertNull(LextongClient.allowedBizHost("https://evil.example"))
        assertNull(LextongClient.allowedBizHost("https://lxt6.cn.evil.example"))
        assertNull(LextongClient.allowedBizHost("https://evil-lxt6.cn"))
        assertNull(LextongClient.allowedBizHost("http://v3-app.lxt6.cn"))
        assertNull(LextongClient.allowedBizHost("https://user@v3-app.lxt6.cn"))
        assertNull(LextongClient.allowedBizHost("https://v3-app.lxt6.cn:8443"))
        assertNull(LextongClient.allowedBizHost("https://v3-app.lxt6.cn/path"))
    }
    @Test fun relativeRedirectResolvedThenWhitelisted() {
        val next = UpdateClient.resolveRedirect(
            "https://gh-proxy.com/https://github.com/a/b.apk", "/release/b.apk")
        assertEquals("https://gh-proxy.com/release/b.apk", next)
        assertEquals(true, UpdateClient.isAllowedApk(next!!))
        val evil = UpdateClient.resolveRedirect("https://github.com/a/b.apk", "//evil.example/b.apk")
        assertEquals(false, UpdateClient.isAllowedApk(evil!!))
    }
}
