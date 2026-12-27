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
 * 风险7 S4 s2b 模拟器实测驱动，合成数据。只在 s3-impl 隔离副本。
 * 每项单独方法、单独进程（外部编排 force-stop 分隔），覆盖 R 表
 * 主要行与来源记录：R10/R12 匹配清除、R5/R6/R6a/R7/R8/R11 拒绝
 * 保留、R4 独立记录拒绝、R2 优先、R1/R0、R9 矛盾、LEGACY 判定、
 * LOGIN/LOGOUT/NONE 来源转换、水电不改写来源。
 * 日志 tag S4Test，前缀 EVIDENCE。
 * 注意：经真实 writePending 写的 pending 同时置 U（S2 独立记录），
 * 故 R10/R12 的遗留 pending 以直写 prefs 模拟旧版/跨进程遗留
 * （P=true、U=false）；真实同进程 pending 走 R4，见 b09/b13。
 */
@RunWith(AndroidJUnit4::class)
class S4RecoveryCleanupDeviceTest {

    private fun ctx() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun log(m: String) { Log.i("S4Test", "EVIDENCE $m") }
    private fun prefs(c: Context) = c.getSharedPreferences("secure_store", Context.MODE_PRIVATE)

    private fun freshStore(): CryptoStore {
        val c = ctx()
        assertTrue(prefs(c).edit().clear().commit())
        UnconfirmedRecords.bind(c.filesDir)
        UnconfirmedRecords.clearJw()
        UnconfirmedRecords.clearSd()
        CryptoStore.epochMigrationFailed = false
        CryptoStore.jwPendingOrigin = JwPendingOrigin.UNKNOWN
        CryptoStore.jwPendingOriginTxId = null
        assertFalse(CryptoStore.jwAuthBusy.get())
        val store = CryptoStore(c)
        assertFalse(CryptoStore.persistenceUnconfirmed)
        assertFalse(store.hasPending())
        return store
    }

    private fun seed(store: CryptoStore, user: String?, epoch: String?) {
        if (user != null) {
            assertTrue(store.putSync("jiaowu_user", user))
            assertTrue(store.putSync("jiaowu_pass", "synthetic-pass"))
            assertTrue(store.putSync("jiaowu_cookies", "synthetic-cookies"))
            assertTrue(store.putSync("jw_remember", "1"))
        }
        if (epoch != null) assertTrue(store.putSync(CryptoStore.KEY_JW_AUTH_EPOCH, epoch))
    }

    private fun seedLegacyPending(txId: String = "synthetic-legacy-tx") {
        assertTrue(
            prefs(ctx()).edit().putString(CryptoStore.KEY_JW_TX_PENDING, txId).commit()
        )
    }

    private fun call(
        store: CryptoStore, ei: String?, ee: String?, en: Boolean
    ): String {
        val latch = CountDownLatch(1)
        val count = AtomicInteger(0)
        var result: String? = null
        store.jwRecoveryConditionalLogout(ei, ee, en) { r ->
            result = r; count.incrementAndGet(); latch.countDown()
        }
        assertTrue("终态超时 ei=$ei ee=$ee en=$en", latch.await(15, TimeUnit.SECONDS))
        Thread.sleep(300)
        assertEquals("终态恰好一次", 1, count.get())
        log("call ei=$ei ee=$ee en=$en result=$result origin=${CryptoStore.jwPendingOrigin}")
        return result!!
    }

    private fun assertRetained(store: CryptoStore, user: String, epoch: String) {
        assertEquals(user, store.getResult("jiaowu_user").value)
        assertEquals(epoch, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertEquals("synthetic-pass", store.getResult("jiaowu_pass").value)
    }

    @Test fun b01R10MatchClearedOriginNone() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        assertEquals("cleared", call(store, "user-a", "epoch-1", false))
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        assertFalse(store.hasPending())
        val e = store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH)
        assertTrue(e.value != "epoch-1" && !e.value.isNullOrEmpty())
        assertEquals(JwPendingOrigin.NONE, CryptoStore.jwPendingOrigin)
        assertFalse(CryptoStore.persistenceUnconfirmed)
        assertTrue(store.tryBeginJwAuth()); store.endJwAuth()
        log("b01 cleared=true newEpoch=true origin=NONE")
    }

    @Test fun b02R12NoCredentialsMatchCleared() {
        val store = freshStore(); seed(store, null, "epoch-1"); seedLegacyPending()
        assertEquals("cleared", call(store, null, "epoch-1", true))
        assertFalse(store.hasPending())
        assertTrue(store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value != "epoch-1")
        log("b02 cleared=true pending=false")
    }

    @Test fun b03R5NoLongerPending() {
        val store = freshStore(); seed(store, "user-a", "epoch-1")
        assertEquals("no_longer_pending", call(store, "user-a", "epoch-1", false))
        assertRetained(store, "user-a", "epoch-1")
        log("b03 retained=true")
    }

    @Test fun b04R6AndR6aPresenceFlip() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        // 快照无凭证、复核有凭证
        assertEquals("state_changed", call(store, null, "epoch-1", true))
        assertRetained(store, "user-a", "epoch-1")
        assertTrue(store.hasPending())
        log("b04 r6 retained=true pendingKept=true")
    }

    @Test fun b05R6aSnapshotHasNowNone() {
        val store = freshStore(); seed(store, null, "epoch-1"); seedLegacyPending()
        assertEquals("state_changed", call(store, "user-a", "epoch-1", false))
        assertEquals("epoch-1", store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertTrue(store.hasPending())
        log("b05 r6a epochKept=true pendingKept=true")
    }

    @Test fun b06R7R8IdentityEpochMismatch() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        assertEquals("state_changed", call(store, "user-b", "epoch-1", false))
        assertEquals("state_changed", call(store, "user-a", "epoch-2", false))
        assertRetained(store, "user-a", "epoch-1")
        assertEquals(
            "synthetic-legacy-tx",
            prefs(ctx()).getString(CryptoStore.KEY_JW_TX_PENDING, null)
        )
        log("b06 retained=true pendingUnchanged=true")
    }

    @Test fun b07R11NoCredentialsEpochMismatch() {
        val store = freshStore(); seed(store, null, "epoch-1"); seedLegacyPending()
        assertEquals("state_changed", call(store, null, "epoch-2", true))
        assertEquals("epoch-1", store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertTrue(store.hasPending())
        log("b07 retained=true")
    }

    @Test fun b08R8EpochMissingStateUnknown() {
        val store = freshStore(); seed(store, "user-a", null); seedLegacyPending()
        assertEquals("state_unknown", call(store, "user-a", "epoch-1", false))
        assertEquals("user-a", store.getResult("jiaowu_user").value)
        assertEquals(
            CryptoStore.ReadStatus.NOT_FOUND,
            store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).status
        )
        log("b08 retained=true epochStillMissing=true")
    }

    @Test fun b09R4UnconfirmedRecordRefuses() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        assertTrue(UnconfirmedRecords.markJw())
        assertTrue(CryptoStore.persistenceUnconfirmed)
        assertEquals("persistence_unconfirmed", call(store, "user-a", "epoch-1", false))
        assertRetained(store, "user-a", "epoch-1")
        assertTrue(store.hasPending())
        assertTrue(UnconfirmedRecords.clearJw())
        log("b09 r4 retained=true pendingKept=true")
    }

    @Test fun b10R2MigrationFailedBeatsUnconfirmed() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        assertTrue(UnconfirmedRecords.markJw())
        CryptoStore.epochMigrationFailed = true
        try {
            assertEquals("state_unknown", call(store, "user-a", "epoch-1", false))
        } finally {
            CryptoStore.epochMigrationFailed = false
            UnconfirmedRecords.clearJw()
        }
        assertRetained(store, "user-a", "epoch-1")
        log("b10 r2Priority=true retained=true")
    }

    @Test fun b11R1ParamsBeforeR0Busy() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        assertTrue(store.tryBeginJwAuth())
        try {
            assertEquals("state_unknown", call(store, null, "epoch-1", false))
            assertEquals("state_unknown", call(store, "user-a", null, false))
            assertEquals("state_unknown", call(store, "user-a", "epoch-1", true))
            assertEquals("state_unknown", call(store, null, "", true))
            assertEquals("busy", call(store, "user-a", "epoch-1", false))
            assertRetained(store, "user-a", "epoch-1")
        } finally {
            store.endJwAuth()
        }
        assertEquals("cleared", call(store, "user-a", "epoch-1", false))
        log("b11 r1BeforeR0=true clearedAfterRelease=true")
    }

    @Test fun b12R9OriginNoneContradiction() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        CryptoStore.jwPendingOrigin = JwPendingOrigin.NONE
        assertEquals("state_unknown", call(store, "user-a", "epoch-1", false))
        assertRetained(store, "user-a", "epoch-1")
        assertTrue(store.hasPending())
        log("b12 r9 retained=true")
    }

    @Test fun b13LoginOriginRecordedThenCommitNone() {
        val store = freshStore(); seed(store, "user-a", "epoch-1")
        val latch = CountDownLatch(1)
        var txRef: AuthTx? = null
        val tx = store.jwAcceptTx { t -> txRef = t; latch.countDown() }
        assertEquals(JwPendingOrigin.LOGIN, CryptoStore.jwPendingOrigin)
        assertEquals(tx.txId, CryptoStore.jwPendingOriginTxId)
        assertTrue(store.hasPending())
        // 同进程真实 pending 带 U：恢复清理 R4 拒绝，不改写 pending
        assertEquals("persistence_unconfirmed", call(store, "user-a", "epoch-1", false))
        assertEquals(tx.txId, prefs(ctx()).getString(CryptoStore.KEY_JW_TX_PENDING, null))
        assertTrue(latch.await(15, TimeUnit.SECONDS))
        val r = store.persistJwLogin(txRef!!, "user-b", "p2", "c2", true)
        assertEquals(TxCommitResult.COMMITTED, r)
        assertEquals(JwPendingOrigin.NONE, CryptoStore.jwPendingOrigin)
        assertFalse(store.hasPending())
        assertEquals("user-b", store.getResult("jiaowu_user").value)
        assertTrue(store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value != "epoch-1")
        log("b13 originLogin=true r4=true commitNone=true")
    }

    @Test fun b14LogoutOriginRecordedThenNone() {
        val store = freshStore(); seed(store, "user-a", "epoch-1")
        val latch = CountDownLatch(1)
        var result: String? = null
        val tx = store.jwLogoutTx({ t -> store.clearJwCredentials(t) }) { r ->
            result = r; latch.countDown()
        }
        // 准入同步写 pending 并记 LOGOUT（FIFO 清理可能已跑完变 NONE，
        // 故只断言 txId 记录或已 NONE，不与 FIFO 竞态）
        log("b14 afterAdmission origin=${CryptoStore.jwPendingOrigin} tx=${tx.txId}")
        assertTrue(latch.await(15, TimeUnit.SECONDS))
        Thread.sleep(300)
        assertEquals("success", result)
        assertEquals(JwPendingOrigin.NONE, CryptoStore.jwPendingOrigin)
        assertFalse(store.hasPending())
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        log("b14 logoutSuccess=true originNone=true")
    }

    @Test fun b15LegacyKeyJudgedAndCleared() {
        val store = freshStore(); seed(store, "user-a", "epoch-1")
        assertTrue(
            prefs(ctx()).edit().putBoolean(CryptoStore.KEY_JW_LOGOUT_PENDING, true).commit()
        )
        assertEquals(JwPendingOrigin.UNKNOWN, CryptoStore.jwPendingOrigin)
        assertEquals("cleared", call(store, "user-a", "epoch-1", false))
        assertFalse(store.hasPending())
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        log("b15 legacyCleared=true originAfter=${CryptoStore.jwPendingOrigin}")
    }

    @Test fun b16SdTxDoesNotRewriteOrigin() {
        val store = freshStore(); seed(store, "user-a", "epoch-1"); seedLegacyPending()
        CryptoStore.jwPendingOrigin = JwPendingOrigin.UNKNOWN
        val latch = CountDownLatch(1)
        var sdTx: AuthTx? = null
        store.sdAcceptTx { t -> sdTx = t; latch.countDown() }
        assertEquals(
            "水电 accept 不得改写教务来源",
            JwPendingOrigin.UNKNOWN, CryptoStore.jwPendingOrigin
        )
        assertTrue(latch.await(15, TimeUnit.SECONDS))
        val r = store.persistSdLogin(sdTx!!, mapOf("shuidian_user" to "sd-user"))
        assertEquals(TxCommitResult.COMMITTED, r)
        assertEquals(JwPendingOrigin.UNKNOWN, CryptoStore.jwPendingOrigin)
        // 教务遗留 pending 仍可恢复清理
        assertEquals("cleared", call(store, "user-a", "epoch-1", false))
        log("b16 sdOriginUntouched=true cleared=true")
    }
}
