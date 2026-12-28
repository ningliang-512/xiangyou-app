package com.ning.xiangyou

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * 水电大退丢失复现：登录 commit 后触发 putSdAuth 写回（自动重登/KbSync 路径），
 * 写回成功后 sdPersistenceUnconfirmed 必须为 false，否则进程未真死时
 * 重开 Activity 的冷启动门控会被内存标志拦下、装作未登录。
 */
@RunWith(AndroidJUnit4::class)
class SdWritebackFlagDeviceTest {

    private fun unconfirmedFiles(dir: File): List<String> =
        listOf(
            "auth_unconfirmed_sd", "auth_unconfirmed_sd.tmp",
            "auth_unconfirmed_sd.clearing", "auth_unconfirmed_sd.clearing.tmp"
        ).filter { File(dir, it).exists() }

    @Test
    fun writebackDoesNotPoisonUnconfirmedFlag() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val store = CryptoStore(ctx)
        // 清理既有水电状态（模拟机专用假账号）
        listOf("shuidian_user", "shuidian_pass", "shuidian_openid", "shuidian_cookies",
            CryptoStore.KEY_SD_TX_PENDING).forEach { store.clear(it) }
        unconfirmedFiles(ctx.filesDir).forEach { File(ctx.filesDir, it).delete() }
        // 复位内存标志（同进程跑过其他用例时可能已置真）
        val f = AuthSession::class.java.getDeclaredField("persistenceUnconfirmed")
        f.isAccessible = true
        f.setBoolean(CryptoStore.sdSession, false)

        // 种子登录（走真实 sdAcceptTx + persistSdLogin 事务路径）
        val latch = CountDownLatch(1)
        var commitResult: TxCommitResult? = null
        store.sdAcceptTx { tx ->
            commitResult = store.persistSdLogin(tx, mapOf(
                "shuidian_user" to "sdtest001",
                "shuidian_pass" to "fake-pass",
                "shuidian_openid" to "fake-openid-1",
                "shuidian_cookies" to "{\"a\":\"1\"}"
            ))
            if (commitResult == TxCommitResult.COMMITTED) {
                CryptoStore.sdSetOwner(tx.gen, "sdtest001")
            }
            latch.countDown()
        }
        assertTrue("login tx timeout", latch.await(10, TimeUnit.SECONDS))
        assertEquals(TxCommitResult.COMMITTED, commitResult)
        Log.i("SdRepro", "afterLogin unconfirmed=${CryptoStore.sdPersistenceUnconfirmed} " +
            "pending=${store.hasSdPending()} files=${unconfirmedFiles(ctx.filesDir)}")
        assertFalse("login 后未确认标志应为 false", CryptoStore.sdPersistenceUnconfirmed)
        assertFalse(store.hasSdPending())

        // 写回（shuidianBalance 自动重登发布 / KbSync.runSdOnce 同路径）
        val ok = store.putSdAuth(mapOf(
            "shuidian_openid" to "fake-openid-2",
            "shuidian_cookies" to "{\"a\":\"2\"}"
        ))
        val filesAfter = unconfirmedFiles(ctx.filesDir)
        Log.i("SdRepro", "afterWriteback ok=$ok unconfirmed=${CryptoStore.sdPersistenceUnconfirmed} " +
            "pending=${store.hasSdPending()} files=$filesAfter user=${store.get("shuidian_user")}")
        assertTrue("putSdAuth 应成功", ok)
        assertEquals("未确认记录文件不应残留", emptyList<String>(), filesAfter)
        assertFalse("写回后 pending 应为 false", store.hasSdPending())
        assertFalse(
            "写回成功后 sdPersistenceUnconfirmed 必须为 false（否则大退重开被门控拦下）",
            CryptoStore.sdPersistenceUnconfirmed
        )
        assertEquals("none", store.sdPendingOrigin())
        assertEquals("none", store.sdBlockedReason())
        assertTrue(store.sdHasStoredCredentials())
    }

    @Test
    fun pendingOriginAndBlockedReason() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val store = CryptoStore(ctx)
        // 种子已存凭证
        store.put("shuidian_user", "sdtest001")
        store.put("shuidian_pass", "fake-pass")
        store.put("shuidian_openid", "fake-openid")
        // 登录中断 pending（带 LOGIN 前缀）
        ctx.getSharedPreferences("secure_store", 0).edit().putString(CryptoStore.KEY_SD_TX_PENDING, "LOGIN:tx-1").commit()
        assertEquals("login", store.sdPendingOrigin())
        assertEquals("pending_login", store.sdBlockedReason())
        // 退出中断 pending
        ctx.getSharedPreferences("secure_store", 0).edit().putString(CryptoStore.KEY_SD_TX_PENDING, "LOGOUT:tx-2").commit()
        assertEquals("logout", store.sdPendingOrigin())
        assertEquals("pending_logout", store.sdBlockedReason())
        // 旧格式无前缀
        ctx.getSharedPreferences("secure_store", 0).edit().putString(CryptoStore.KEY_SD_TX_PENDING, "tx-3").commit()
        assertEquals("unknown", store.sdPendingOrigin())
        assertEquals("pending_unknown", store.sdBlockedReason())
        // 清理
        store.clear(CryptoStore.KEY_SD_TX_PENDING)
        assertEquals("none", store.sdPendingOrigin())
    }

    @Test
    fun logoutClearsCredentialsAndDoesNotRestore() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val store = CryptoStore(ctx)
        // 先种子登录
        val loginLatch = CountDownLatch(1)
        store.sdAcceptTx { tx ->
            val r = store.persistSdLogin(tx, mapOf(
                "shuidian_user" to "sdtest001",
                "shuidian_pass" to "fake-pass",
                "shuidian_openid" to "fake-openid-1",
                "shuidian_cookies" to "{\"a\":\"1\"}"
            ))
            if (r == TxCommitResult.COMMITTED) CryptoStore.sdSetOwner(tx.gen, "sdtest001")
            loginLatch.countDown()
        }
        assertTrue(loginLatch.await(10, TimeUnit.SECONDS))
        assertTrue(store.sdHasStoredCredentials())
        // 退出
        val logoutLatch = CountDownLatch(1)
        var result = ""
        store.sdLogoutTx({ tx -> store.clearSdCredentials(tx) }, { r ->
            result = r; logoutLatch.countDown()
        })
        assertTrue(logoutLatch.await(10, TimeUnit.SECONDS))
        assertEquals("success", result)
        Log.i("SdRepro", "afterLogout user=${store.get("shuidian_user")} " +
            "pending=${store.hasSdPending()} unconfirmed=${CryptoStore.sdPersistenceUnconfirmed} " +
            "reason=${store.sdBlockedReason()}")
        assertEquals(null, store.get("shuidian_user"))
        assertFalse(store.sdHasStoredCredentials())
        assertFalse(store.hasSdPending())
        assertEquals("none", store.sdBlockedReason())
    }
}
