package com.ning.xiangyou

import android.content.Context
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * 风险7 S3 s2b 模拟器实测驱动，合成数据。只在 s3-impl 隔离副本。
 * 每项单独方法、单独进程（外部编排 force-stop 分隔，companion 状态
 * 随进程重置），覆盖 C 表主要行：匹配清除、身份/代际不匹配保留、
 * pending/U 拒绝、E 缺失、C1/C0、no_credentials、C12 优先。
 * 日志 tag S3Test，前缀 EVIDENCE。
 */
@RunWith(AndroidJUnit4::class)
class S3ConditionalLogoutDeviceTest {

    private fun ctx() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun log(m: String) { Log.i("S3Test", "EVIDENCE $m") }
    private fun prefs(c: Context) = c.getSharedPreferences("secure_store", Context.MODE_PRIVATE)

    /** 清空合成磁盘状态与独立记录后构造 store（init 不应标记未确认）。 */
    private fun freshStore(): CryptoStore {
        val c = ctx()
        assertTrue("prefs clear commit", prefs(c).edit().clear().commit())
        UnconfirmedRecords.bind(c.filesDir)
        UnconfirmedRecords.clearJw()
        UnconfirmedRecords.clearSd()
        CryptoStore.epochMigrationFailed = false
        assertFalse("busy 应为空闲", CryptoStore.jwAuthBusy.get())
        val store = CryptoStore(c)
        assertFalse("U 前置应为 false", CryptoStore.persistenceUnconfirmed)
        assertFalse("P 前置应为 false", store.hasPending())
        return store
    }

    private fun seed(store: CryptoStore, user: String?, epoch: String?) {
        if (user != null) {
            assertTrue(store.putSync("jiaowu_user", user))
            assertTrue(store.putSync("jiaowu_pass", "synthetic-pass"))
            assertTrue(store.putSync("jiaowu_cookies", "synthetic-cookies"))
            assertTrue(store.putSync("jw_remember", "1"))
        }
        if (epoch != null) {
            assertTrue(store.putSync(CryptoStore.KEY_JW_AUTH_EPOCH, epoch))
        }
    }

    private fun call(store: CryptoStore, ei: String?, ee: String?): String {
        val latch = CountDownLatch(1)
        val count = AtomicInteger(0)
        var result: String? = null
        store.jwConditionalLogout(ei, ee) { r ->
            result = r
            count.incrementAndGet()
            latch.countDown()
        }
        assertTrue("终态超时 ei=$ei ee=$ee", latch.await(15, TimeUnit.SECONDS))
        Thread.sleep(300)
        assertEquals("终态恰好一次", 1, count.get())
        log("call ei=$ei ee=$ee result=$result")
        return result!!
    }

    private fun assertRetained(store: CryptoStore, user: String, epoch: String) {
        assertEquals(user, store.getResult("jiaowu_user").value)
        assertEquals(epoch, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertEquals("synthetic-pass", store.getResult("jiaowu_pass").value)
    }

    @Test fun a01MatchClearedNewEpoch() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1")
        assertEquals("cleared", call(store, "user-a", "epoch-1"))
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_pass").status)
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_cookies").status)
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jw_remember").status)
        assertFalse("pending 应已清除", store.hasPending())
        val newEpoch = store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH)
        assertEquals(CryptoStore.ReadStatus.FOUND, newEpoch.status)
        assertTrue("代际号应已推进", newEpoch.value != "epoch-1" && !newEpoch.value.isNullOrEmpty())
        assertFalse("U 应为 false", CryptoStore.persistenceUnconfirmed)
        assertTrue("busy 应已释放", store.tryBeginJwAuth())
        store.endJwAuth()
        log("a01 newEpochPresent=true pending=false U=false busyFree=true")
    }

    @Test fun a02IdentityMismatchRetained() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1")
        assertEquals("state_changed", call(store, "user-b", "epoch-1"))
        assertRetained(store, "user-a", "epoch-1")
        assertFalse(store.hasPending())
        log("a02 retained=true pending=false")
    }

    @Test fun a03EpochMismatchRetained() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1")
        assertEquals("state_changed", call(store, "user-a", "epoch-2"))
        assertRetained(store, "user-a", "epoch-1")
        assertFalse(store.hasPending())
        log("a03 retained=true pending=false")
    }

    @Test fun a04PendingNativePendingNotOverwritten() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1")
        assertTrue(
            prefs(ctx()).edit()
                .putString(CryptoStore.KEY_JW_TX_PENDING, "synthetic-tx").commit()
        )
        assertEquals("native_pending", call(store, "user-a", "epoch-1"))
        assertRetained(store, "user-a", "epoch-1")
        assertEquals(
            "synthetic-tx",
            prefs(ctx()).getString(CryptoStore.KEY_JW_TX_PENDING, null)
        )
        log("a04 retained=true pendingUnchanged=true")
    }

    @Test fun a05UnconfirmedRecordNativePending() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1")
        assertTrue("独立记录标记", UnconfirmedRecords.markJw())
        assertTrue(CryptoStore.persistenceUnconfirmed)
        assertEquals("native_pending", call(store, "user-a", "epoch-1"))
        assertRetained(store, "user-a", "epoch-1")
        assertFalse("不得写退出 pending", store.hasPending())
        assertTrue(UnconfirmedRecords.clearJw())
        log("a05 retained=true pending=false")
    }

    @Test fun a06EpochMissingStateUnknownNoMigrationWrite() {
        val store = freshStore()
        seed(store, "user-a", null)
        assertEquals("state_unknown", call(store, "user-a", "epoch-1"))
        assertEquals("user-a", store.getResult("jiaowu_user").value)
        assertEquals(
            "E 仍缺失，未补迁移",
            CryptoStore.ReadStatus.NOT_FOUND,
            store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).status
        )
        assertFalse(store.hasPending())
        log("a06 retained=true epochStillMissing=true")
    }

    @Test fun a07EmptyParamsBeforeBusyThenBusyThenCleared() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1")
        assertTrue(store.tryBeginJwAuth()) // 人工占用互斥
        try {
            // C1 优先于 C0：参数空不取互斥，直接 state_unknown
            assertEquals("state_unknown", call(store, "", "epoch-1"))
            assertEquals("state_unknown", call(store, null, null))
            assertEquals("state_unknown", call(store, "user-a", ""))
            // C0：参数有效但互斥被占用
            assertEquals("busy", call(store, "user-a", "epoch-1"))
            assertRetained(store, "user-a", "epoch-1")
            assertFalse(store.hasPending())
        } finally {
            store.endJwAuth()
        }
        // 释放后同一期望值可走通，证明 busy 释放恰好一次且状态未被破坏
        assertEquals("cleared", call(store, "user-a", "epoch-1"))
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        log("a07 c1BeforeC0=true busyRetained=true clearedAfterRelease=true")
    }

    @Test fun a08NoCredentialsEpochValid() {
        val store = freshStore()
        seed(store, null, "epoch-1")
        assertEquals("no_credentials", call(store, "user-a", "epoch-1"))
        assertEquals("epoch-1", store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertFalse(store.hasPending())
        log("a08 epochUnchanged=true pending=false")
    }

    @Test fun a09MigrationFailedBeatsPending() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1")
        assertTrue(
            prefs(ctx()).edit()
                .putString(CryptoStore.KEY_JW_TX_PENDING, "synthetic-tx").commit()
        )
        CryptoStore.epochMigrationFailed = true
        try {
            // C12 优先于 C2：M=true 时即使 P=true 也 state_unknown
            assertEquals("state_unknown", call(store, "user-a", "epoch-1"))
        } finally {
            CryptoStore.epochMigrationFailed = false
        }
        assertRetained(store, "user-a", "epoch-1")
        log("a09 c12Priority=true retained=true")
    }

    @Test fun a10NoIdentityNoEpochIsC5() {
        val store = freshStore()
        seed(store, null, null)
        assertEquals("state_unknown", call(store, "user-a", "epoch-1"))
        assertFalse(store.hasPending())
        log("a10 c5BeforeC6=true")
    }
}
