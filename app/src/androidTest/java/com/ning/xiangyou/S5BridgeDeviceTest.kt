package com.ning.xiangyou

import android.content.Context
import android.content.Intent
import android.util.Log
import android.widget.FrameLayout
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * 风险7 S5 s2b 模拟器实测驱动，合成数据。只在 s3-impl 隔离副本、
 * 只碰 emulator-5554（AVD s2b，外部编排核对）。每项单独方法、
 * 单独进程，覆盖 Bridge 入口主要路径：getState 一致性快照字段
 * （身份/代际/P/U/迁移状态同次组装）、jwConditionalLogout 与
 * jwRecoveryConditionalLogout 的匹配清除、拒绝区分、终态恰好
 * 一次、入队成功不提前报 cleared（FIFO 阻塞注入）。
 * Bridge 以真实 MainActivity 为宿主构造（JS 启动在干净状态下
 * 先行完成，之后才播种合成数据，避免现 JS 启动自动恢复干扰）；
 * 调用直达 Bridge 方法，不经 index.html（S6 未接）。
 * 尾巴1 后 c02 断言旧数据在 getState 快照时迁移；c04 以注入 M
 * 证明快照重试迁移（真实失败置位路径见 Tail1 f05）、
 * U 含 S2 独立
 * 记录使真实 pending 恢复走 R4（c13）、EN 且 epoch 为空被 S4
 * 准入拒绝（c10）。
 */
@RunWith(AndroidJUnit4::class)
class S5BridgeDeviceTest {

    private fun ctx() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun log(m: String) { Log.i("S5Test", "EVIDENCE $m") }
    private fun prefs(c: Context) = c.getSharedPreferences("secure_store", Context.MODE_PRIVATE)

    private class Harness(val bridge: Bridge, val chaoxing: ChaoxingClient) {
        val replies = ConcurrentHashMap<String, JSONObject>()
        val counts = ConcurrentHashMap<String, AtomicInteger>()
        val latches = ConcurrentHashMap<String, CountDownLatch>()
        private val seq = AtomicInteger(0)
        fun nextCb(): String {
            val id = "cb${seq.incrementAndGet()}"
            latches[id] = CountDownLatch(1)
            counts[id] = AtomicInteger(0)
            return id
        }
        fun onReply(id: String, json: JSONObject) {
            replies[id] = json
            counts[id]?.incrementAndGet()
            latches[id]?.countDown()
        }
        fun await(id: String): JSONObject {
            assertTrue("回复超时 $id", latches[id]!!.await(15, TimeUnit.SECONDS))
            Thread.sleep(300)
            assertEquals("回复恰好一次 $id", 1, counts[id]!!.get())
            return replies[id]!!
        }
        fun assertNoReplyYet(id: String, ms: Long) {
            assertFalse("不得提前回复 $id", latches[id]!!.await(ms, TimeUnit.MILLISECONDS))
            assertEquals(0, counts[id]!!.get())
        }
    }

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

    /** 干净状态下启动 MainActivity 让现 JS 完成启动，再构造被测 Bridge。 */
    private fun makeBridge(store: CryptoStore): Harness {
        val instr = InstrumentationRegistry.getInstrumentation()
        val intent = Intent(ctx(), MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val activity = instr.startActivitySync(intent)
        instr.waitForIdleSync()
        Thread.sleep(2000)
        val chaoxing = ChaoxingClient()
        lateinit var harness: Harness
        val bridge = Bridge(
            activity,
            { FrameLayout(ctx()) },
            store,
            ShuidianClient(),
            chaoxing,
            LextongClient(),
            { throw IllegalStateException("jwWebLogin not used in S5 test") },
            { id, json -> harness.onReply(id, json) },
            { _, _ -> }
        )
        harness = Harness(bridge, chaoxing)
        return harness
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
        assertTrue(prefs(ctx()).edit().putString(CryptoStore.KEY_JW_TX_PENDING, txId).commit())
    }

    private fun resetData(store: CryptoStore, user: String?, epoch: String?, pending: Boolean) {
        assertTrue(prefs(ctx()).edit().clear().commit())
        UnconfirmedRecords.clearJw()
        CryptoStore.epochMigrationFailed = false
        CryptoStore.jwPendingOrigin = JwPendingOrigin.UNKNOWN
        CryptoStore.jwPendingOriginTxId = null
        seed(store, user, epoch)
        if (pending) seedLegacyPending()
    }

    private fun getState(h: Harness): JSONObject {
        val id = h.nextCb(); h.bridge.getState(id); return h.await(id)
    }

    private fun conditional(h: Harness, ei: String?, ee: String?): JSONObject {
        val id = h.nextCb(); h.bridge.jwConditionalLogout(id, ei, ee); return h.await(id)
    }

    private fun recovery(h: Harness, ei: String?, ee: String?, en: Boolean): JSONObject {
        val id = h.nextCb(); h.bridge.jwRecoveryConditionalLogout(id, ei, ee, en); return h.await(id)
    }

    private fun assertResult(json: JSONObject, ok: Boolean, result: String) {
        assertEquals("ok", ok, json.getBoolean("ok"))
        assertEquals("result", result, json.getString("result"))
        if (!ok) assertEquals("error 与 result 同码", result, json.getString("error"))
    }

    private fun assertRetained(store: CryptoStore, user: String, epoch: String) {
        assertEquals(user, store.getResult("jiaowu_user").value)
        assertEquals(epoch, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertEquals("synthetic-pass", store.getResult("jiaowu_pass").value)
    }

    @Test fun c01GetStateSnapshotFields() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1")
        // 内存展示身份与磁盘权威身份故意不同：快照字段必须取磁盘。
        h.chaoxing.restore("display-user", "{\"synthetic\":\"1\"}")
        val st = getState(h)
        assertTrue(st.getBoolean("ok"))
        assertEquals("display-user", st.getString("jwUser"))
        assertTrue(st.getBoolean("jwAuthSnapshotAvailable"))
        assertEquals("user-a", st.getString("jwAuthIdentity"))
        assertEquals("epoch-1", st.getString("jwAuthEpoch"))
        assertFalse(st.getBoolean("jwAuthNoCredentials"))
        assertFalse(st.getBoolean("jwAuthPending"))
        assertFalse(st.getBoolean("jwAuthPersistenceUnconfirmed"))
        assertFalse(st.getBoolean("jwLogoutPending"))
        assertFalse(st.getBoolean("persistenceUnconfirmed"))
        assertFalse(st.getBoolean("jwEpochMigrationFailed"))
        assertEquals("epoch_present", st.getString("jwAuthMigrationState"))
        val snap = store.jwAuthSnapshot()
        assertEquals("user-a", snap.identity)
        assertEquals("epoch-1", snap.epoch)
        log("c01 snapshotIdentity=user-a displayUser=display-user epochPresent=true")
    }

    @Test fun c02GetStateEpochMissingMigrates() {
        val store = freshStore(); val h = makeBridge(store)
        // 升级旧数据形态：有凭证、无代际号。getState 快照时迁移（尾巴1）。
        seed(store, "user-a", null)
        val st = getState(h)
        assertTrue(st.getBoolean("jwAuthSnapshotAvailable"))
        assertEquals("user-a", st.getString("jwAuthIdentity"))
        assertFalse(st.isNull("jwAuthEpoch"))
        val migrated = st.getString("jwAuthEpoch")
        assertTrue(migrated.isNotEmpty())
        assertEquals("epoch_present", st.getString("jwAuthMigrationState"))
        assertFalse(st.getBoolean("jwEpochMigrationFailed"))
        // 迁移已落盘且与快照同值；二次读取不重复迁移（代际号稳定）。
        assertEquals(migrated, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertEquals(migrated, getState(h).getString("jwAuthEpoch"))
        // 旧期望值不匹配迁移后代际号：拒绝保留，不降级清理。
        assertResult(conditional(h, "user-a", "epoch-1"), false, "state_changed")
        assertEquals("user-a", store.getResult("jiaowu_user").value)
        assertEquals(migrated, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        log("c02 epochMissingMigrated=true epochPresent=true stable=true staleExpected=state_changed")
    }

    @Test fun c03GetStateNoCredentials() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, null, "epoch-1")
        val st = getState(h)
        assertTrue(st.getBoolean("jwAuthSnapshotAvailable"))
        assertTrue(st.isNull("jwAuthIdentity"))
        assertTrue(st.getBoolean("jwAuthNoCredentials"))
        assertEquals("epoch-1", st.getString("jwAuthEpoch"))
        log("c03 noCredentials=true epoch=epoch-1")
    }

    @Test fun c04GetStateMigrationFailedRetryMigrates() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1"); seedLegacyPending()
        // 尾巴1：M 置位（上次迁移失败）时快照先重试迁移；成功后
        // M 清除、代际号换新。真实失败置位路径见 Tail1 f05。
        CryptoStore.epochMigrationFailed = true
        val st = getState(h)
        assertTrue(st.getBoolean("jwAuthSnapshotAvailable"))
        assertEquals("user-a", st.getString("jwAuthIdentity"))
        assertFalse(st.isNull("jwAuthEpoch"))
        val migrated = st.getString("jwAuthEpoch")
        assertTrue(migrated.isNotEmpty() && migrated != "epoch-1")
        assertFalse(st.getBoolean("jwEpochMigrationFailed"))
        assertEquals("epoch_present", st.getString("jwAuthMigrationState"))
        assertTrue(st.getBoolean("jwAuthPending"))
        // 旧代际号期望值失效：条件清理 native_pending、恢复清理
        // state_changed，均不清理；凭证与 pending 保留。
        assertResult(conditional(h, "user-a", "epoch-1"), false, "native_pending")
        assertResult(recovery(h, "user-a", "epoch-1", false), false, "state_changed")
        assertRetained(store, "user-a", migrated)
        assertTrue(store.hasPending())
        log("c04 migrationRetry=true mCleared=true epochRotated=true staleRefused=true")
    }

    @Test fun c05GetStateIdentityUnreadableUnavailable() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, null, "epoch-1")
        assertTrue(prefs(ctx()).edit().putString("jiaowu_user", "not-encrypted").commit())
        val st = getState(h)
        assertFalse(st.getBoolean("jwAuthSnapshotAvailable"))
        assertTrue(st.isNull("jwAuthIdentity"))
        assertTrue(st.isNull("jwAuthEpoch"))
        assertFalse(st.getBoolean("jwAuthNoCredentials"))
        assertEquals("unavailable", st.getString("jwAuthMigrationState"))
        // P/U 为同次原值，不强置 true（避免现 JS 启动误触发无条件退出）。
        assertFalse(st.getBoolean("jwAuthPending"))
        assertFalse(st.getBoolean("jwAuthPersistenceUnconfirmed"))
        assertFalse(st.getBoolean("jwLogoutPending"))
        assertFalse(st.getBoolean("persistenceUnconfirmed"))
        assertResult(conditional(h, "user-a", "epoch-1"), false, "state_unknown")
        log("c05 unavailable=true puLiteralFalse=true conditional=state_unknown")
    }

    @Test fun c06ConditionalMatchCleared() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1")
        h.chaoxing.restore("user-a", "{\"synthetic\":\"1\"}")
        assertResult(conditional(h, "user-a", "epoch-1"), true, "cleared")
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        assertFalse(store.hasPending())
        val e = store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH)
        assertTrue(e.value != "epoch-1" && !e.value.isNullOrEmpty())
        assertEquals("内存会话已清", null, h.chaoxing.userName)
        assertTrue(store.tryBeginJwAuth()); store.endJwAuth()
        log("c06 cleared=true newEpoch=true memoryCleared=true busyReleased=true")
    }

    @Test fun c07ConditionalRejections() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1")
        assertResult(conditional(h, "user-b", "epoch-1"), false, "state_changed")
        assertResult(conditional(h, "user-a", "epoch-2"), false, "state_changed")
        assertRetained(store, "user-a", "epoch-1")
        seedLegacyPending()
        assertResult(conditional(h, "user-a", "epoch-1"), false, "native_pending")
        assertEquals(
            "synthetic-legacy-tx",
            prefs(ctx()).getString(CryptoStore.KEY_JW_TX_PENDING, null)
        )
        assertRetained(store, "user-a", "epoch-1")
        assertTrue(prefs(ctx()).edit().remove(CryptoStore.KEY_JW_TX_PENDING).commit())
        assertTrue(store.tryBeginJwAuth())
        try {
            assertResult(conditional(h, "", "epoch-1"), false, "state_unknown")
            assertResult(conditional(h, null, null), false, "state_unknown")
            assertResult(conditional(h, "user-a", "epoch-1"), false, "busy")
        } finally {
            store.endJwAuth()
        }
        assertRetained(store, "user-a", "epoch-1")
        // 无凭证：删凭证键保留代际号
        assertTrue(
            prefs(ctx()).edit().remove("jiaowu_user").remove("jiaowu_pass")
                .remove("jiaowu_cookies").remove("jw_remember").commit()
        )
        assertResult(conditional(h, "user-a", "epoch-1"), false, "no_credentials")
        assertEquals("epoch-1", store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        log("c07 stateChanged/nativePending/stateUnknown/busy/noCredentials retained=true")
    }

    @Test fun c08ConditionalNotClearedBeforeTerminal() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1")
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        CryptoStore.enqueue {
            started.countDown()
            release.await(15, TimeUnit.SECONDS)
        }
        assertTrue(started.await(15, TimeUnit.SECONDS))
        val id = h.nextCb()
        h.bridge.jwConditionalLogout(id, "user-a", "epoch-1")
        // 已入队但 FIFO 清理未执行：不得提前报 cleared，凭证仍在，
        // pending 已写、互斥仍持有。
        h.assertNoReplyYet(id, 700)
        assertRetained(store, "user-a", "epoch-1")
        assertTrue(store.hasPending())
        assertFalse("互斥保持到终态", store.tryBeginJwAuth())
        release.countDown()
        assertResult(h.await(id), true, "cleared")
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        assertFalse(store.hasPending())
        assertTrue(store.tryBeginJwAuth()); store.endJwAuth()
        log("c08 noEarlyCleared=true clearedAfterTerminal=true")
    }

    @Test fun c09RecoveryMatchCleared() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1"); seedLegacyPending()
        h.chaoxing.restore("user-a", "{\"synthetic\":\"1\"}")
        assertResult(recovery(h, "user-a", "epoch-1", false), true, "cleared")
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        assertFalse(store.hasPending())
        assertTrue(store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value != "epoch-1")
        assertEquals(null, h.chaoxing.userName)
        // EN=true 无凭证匹配
        resetData(store, null, "epoch-9", pending = true)
        assertResult(recovery(h, null, "epoch-9", true), true, "cleared")
        assertFalse(store.hasPending())
        assertTrue(store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value != "epoch-9")
        log("c09 recoveryCleared=true enCleared=true")
    }

    @Test fun c10RecoveryRejections() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1")
        assertResult(recovery(h, "user-a", "epoch-1", false), false, "no_longer_pending")
        assertRetained(store, "user-a", "epoch-1")
        seedLegacyPending()
        assertResult(recovery(h, "user-b", "epoch-1", false), false, "state_changed")
        assertResult(recovery(h, "user-a", "epoch-2", false), false, "state_changed")
        assertResult(recovery(h, null, "epoch-1", true), false, "state_changed")
        assertRetained(store, "user-a", "epoch-1")
        assertEquals(
            "synthetic-legacy-tx",
            prefs(ctx()).getString(CryptoStore.KEY_JW_TX_PENDING, null)
        )
        assertTrue(store.tryBeginJwAuth())
        try {
            assertResult(recovery(h, "user-a", "epoch-1", false), false, "busy")
            assertResult(recovery(h, "user-a", "epoch-1", true), false, "state_unknown")
        } finally {
            store.endJwAuth()
        }
        assertRetained(store, "user-a", "epoch-1")
        // 缺口：无凭证且无代际号、EE 为空，rev8 允许组合现被 S4 拒绝。
        resetData(store, null, null, pending = true)
        assertResult(recovery(h, null, "", true), false, "state_unknown")
        assertResult(recovery(h, null, null, true), false, "state_unknown")
        assertTrue(store.hasPending())
        log("c10 noLongerPending/stateChanged/busy/stateUnknown/enEmptyEpochGap=true")
    }

    @Test fun c11RecoveryNotClearedBeforeTerminal() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1"); seedLegacyPending()
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        CryptoStore.enqueue {
            started.countDown()
            release.await(15, TimeUnit.SECONDS)
        }
        assertTrue(started.await(15, TimeUnit.SECONDS))
        val id = h.nextCb()
        h.bridge.jwRecoveryConditionalLogout(id, "user-a", "epoch-1", false)
        h.assertNoReplyYet(id, 700)
        assertRetained(store, "user-a", "epoch-1")
        assertTrue(store.hasPending())
        assertTrue(
            "遗留 pending 已被本事务覆盖",
            prefs(ctx()).getString(CryptoStore.KEY_JW_TX_PENDING, null) != "synthetic-legacy-tx"
        )
        assertFalse(store.tryBeginJwAuth())
        release.countDown()
        assertResult(h.await(id), true, "cleared")
        assertEquals(CryptoStore.ReadStatus.NOT_FOUND, store.getResult("jiaowu_user").status)
        assertFalse(store.hasPending())
        log("c11 noEarlyCleared=true clearedAfterTerminal=true")
    }

    @Test fun c12SnapshotJudgesLegacyOriginThenRecoveryClears() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1")
        assertTrue(
            prefs(ctx()).edit().putBoolean(CryptoStore.KEY_JW_LOGOUT_PENDING, true).commit()
        )
        assertEquals(JwPendingOrigin.UNKNOWN, CryptoStore.jwPendingOrigin)
        val st = getState(h)
        assertTrue(st.getBoolean("jwAuthPending"))
        assertTrue(st.getBoolean("jwLogoutPending"))
        assertFalse(st.getBoolean("jwAuthPersistenceUnconfirmed"))
        assertEquals("快照持锁读取判定 LEGACY", JwPendingOrigin.LEGACY, CryptoStore.jwPendingOrigin)
        assertResult(recovery(h, "user-a", "epoch-1", false), true, "cleared")
        assertFalse(store.hasPending())
        log("c12 legacyJudgedBySnapshot=true recoveryCleared=true")
    }

    @Test fun c13UnconfirmedRecordRecoveryRefusedR4() {
        val store = freshStore(); val h = makeBridge(store)
        seed(store, "user-a", "epoch-1"); seedLegacyPending()
        // 真实数据形态：pending 伴随 S2 独立未确认记录，U=true。
        assertTrue(UnconfirmedRecords.markJw())
        try {
            val st = getState(h)
            assertTrue(st.getBoolean("jwAuthPending"))
            assertTrue(st.getBoolean("jwAuthPersistenceUnconfirmed"))
            assertTrue(st.getBoolean("jwLogoutPending"))
            assertTrue(st.getBoolean("persistenceUnconfirmed"))
            assertEquals("user-a", st.getString("jwAuthIdentity"))
            assertEquals("epoch-1", st.getString("jwAuthEpoch"))
            // 缺口：1A 恢复在真实数据上走 R4 拒绝，不清理、不降级。
            assertResult(
                recovery(h, "user-a", "epoch-1", false), false, "persistence_unconfirmed"
            )
            assertResult(conditional(h, "user-a", "epoch-1"), false, "native_pending")
        } finally {
            UnconfirmedRecords.clearJw()
        }
        assertRetained(store, "user-a", "epoch-1")
        assertTrue(store.hasPending())
        log("c13 puTrue=true recovery=persistence_unconfirmed conditional=native_pending retained=true")
    }
}
