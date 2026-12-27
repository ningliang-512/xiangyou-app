package com.ning.xiangyou

import android.content.Context
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * 风险7尾巴1 s2b 模拟器实测驱动，合成数据。只在 s3-impl 隔离
 * 副本、只碰 emulator-5554（AVD s2b，外部编排核对）。每项单独
 * 方法、单独进程。旧格式种子（有凭证无代际号/代际号损坏/
 * 遗留 pending）后以快照读取模拟升级后首次 getState，断言
 * 迁移成功两路与失败一路：
 * - 成功：代际号落盘、快照 epoch_present、稳定不重复迁移、
 *   条件/恢复清理可用迁移后代际号走通；
 * - 失败：isolated 变体 beforeCommit 注入（生产变体无注入，
 *   f05 以构建标识 assume 跳过），M 置位、快照 epoch=null
 *   migration_failed、清理拒绝保留；撤注入后下次快照重试成功。
 */
@RunWith(AndroidJUnit4::class)
class Tail1MigrationDeviceTest {

    private fun ctx() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun log(m: String) { Log.i("Tail1Test", "EVIDENCE $m") }
    private fun prefs(c: Context) = c.getSharedPreferences("secure_store", Context.MODE_PRIVATE)
    private fun gateFile() = File(ctx().filesDir, "s2_gate_inject_before_commit")

    private fun freshStore(): CryptoStore {
        val c = ctx()
        assertTrue(prefs(c).edit().clear().commit())
        UnconfirmedRecords.bind(c.filesDir)
        UnconfirmedRecords.clearJw()
        UnconfirmedRecords.clearSd()
        gateFile().delete()
        CryptoStore.epochMigrationFailed = false
        CryptoStore.jwPendingOrigin = JwPendingOrigin.UNKNOWN
        CryptoStore.jwPendingOriginTxId = null
        assertFalse(CryptoStore.jwAuthBusy.get())
        val store = CryptoStore(c)
        assertFalse(CryptoStore.persistenceUnconfirmed)
        assertFalse(store.hasPending())
        return store
    }

    /** 旧格式种子：凭证齐全、无代际号（epoch=null 时不写）。 */
    private fun seedOld(store: CryptoStore, user: String?, epoch: String? = null) {
        if (user != null) {
            assertTrue(store.putSync("jiaowu_user", user))
            assertTrue(store.putSync("jiaowu_pass", "synthetic-pass"))
            assertTrue(store.putSync("jiaowu_cookies", "synthetic-cookies"))
            assertTrue(store.putSync("jw_remember", "1"))
        }
        if (epoch != null) assertTrue(store.putSync(CryptoStore.KEY_JW_AUTH_EPOCH, epoch))
    }

    private fun conditional(store: CryptoStore, ei: String?, ee: String?): String {
        val latch = CountDownLatch(1)
        val count = AtomicInteger(0)
        var result: String? = null
        store.jwConditionalLogout(ei, ee) { r ->
            result = r; count.incrementAndGet(); latch.countDown()
        }
        assertTrue("终态超时", latch.await(15, TimeUnit.SECONDS))
        Thread.sleep(300)
        assertEquals("终态恰好一次", 1, count.get())
        return result!!
    }

    private fun recovery(
        store: CryptoStore, ei: String?, ee: String?, en: Boolean
    ): String {
        val latch = CountDownLatch(1)
        val count = AtomicInteger(0)
        var result: String? = null
        store.jwRecoveryConditionalLogout(ei, ee, en) { r ->
            result = r; count.incrementAndGet(); latch.countDown()
        }
        assertTrue("终态超时", latch.await(15, TimeUnit.SECONDS))
        Thread.sleep(300)
        assertEquals("终态恰好一次", 1, count.get())
        return result!!
    }

    @Test fun f01OldDataMigratesThenConditionalClears() {
        val store = freshStore()
        seedOld(store, "user-a")
        assertEquals(
            CryptoStore.ReadStatus.NOT_FOUND,
            store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).status
        )
        val snap = store.jwAuthSnapshot()
        assertTrue(snap.available)
        assertEquals("user-a", snap.identity)
        assertTrue(!snap.epoch.isNullOrEmpty())
        assertEquals("epoch_present", snap.migrationState)
        assertFalse(snap.epochMigrationFailed)
        assertFalse(snap.pendingPresent)
        // 已落盘、凭证未动、二次快照不重复迁移。
        assertEquals(snap.epoch, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertEquals("synthetic-pass", store.getResult("jiaowu_pass").value)
        assertEquals(snap.epoch, store.jwAuthSnapshot().epoch)
        // 迁移后条件清理可走通（旧数据此前卡 C5）。
        assertEquals("cleared", conditional(store, "user-a", snap.epoch))
        assertEquals(
            CryptoStore.ReadStatus.NOT_FOUND,
            store.getResult("jiaowu_user").status
        )
        assertTrue(store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value != snap.epoch)
        log("f01 migrated=true stable=true conditionalCleared=true")
    }

    @Test fun f02NoCredentialsMigratesEpoch() {
        val store = freshStore()
        seedOld(store, null)
        val snap = store.jwAuthSnapshot()
        assertTrue(snap.available)
        assertTrue(snap.noCredentials)
        assertEquals(null, snap.identity)
        assertTrue(!snap.epoch.isNullOrEmpty())
        assertEquals("epoch_present", snap.migrationState)
        assertEquals(snap.epoch, store.jwAuthSnapshot().epoch)
        log("f02 noCredentials migrated=true epochPresent=true")
    }

    @Test fun f03LegacyPendingMigratesThenRecoveryClears() {
        val store = freshStore()
        seedOld(store, "user-a")
        assertTrue(
            prefs(ctx()).edit()
                .putString(CryptoStore.KEY_JW_TX_PENDING, "synthetic-legacy-tx")
                .commit()
        )
        val snap = store.jwAuthSnapshot()
        assertTrue(snap.available)
        assertTrue(snap.pendingPresent)
        assertFalse(snap.persistenceUnconfirmed)
        assertTrue(!snap.epoch.isNullOrEmpty())
        assertEquals("epoch_present", snap.migrationState)
        // 遗留 pending 未被迁移改写；恢复清理凭迁移后代际号走通。
        assertEquals(
            "synthetic-legacy-tx",
            prefs(ctx()).getString(CryptoStore.KEY_JW_TX_PENDING, null)
        )
        assertEquals("cleared", recovery(store, "user-a", snap.epoch, false))
        assertFalse(store.hasPending())
        assertEquals(
            CryptoStore.ReadStatus.NOT_FOUND,
            store.getResult("jiaowu_user").status
        )
        log("f03 legacyPending migrated=true pendingKept=true recoveryCleared=true")
    }

    @Test fun f04CorruptEpochOverwrittenByMigration() {
        val store = freshStore()
        seedOld(store, "user-a")
        assertTrue(
            prefs(ctx()).edit()
                .putString(CryptoStore.KEY_JW_AUTH_EPOCH, "not-encrypted")
                .commit()
        )
        assertEquals(
            CryptoStore.ReadStatus.ERROR,
            store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).status
        )
        val snap = store.jwAuthSnapshot()
        assertTrue(snap.available)
        assertEquals("user-a", snap.identity)
        assertTrue(!snap.epoch.isNullOrEmpty())
        assertEquals("epoch_present", snap.migrationState)
        assertEquals(snap.epoch, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertEquals("synthetic-pass", store.getResult("jiaowu_pass").value)
        log("f04 corruptEpoch migrated=true credentialsKept=true")
    }

    @Test fun f05MigrationFailureSetsMFailClosedThenRetrySucceeds() {
        // 失败注入仅 isolated 变体编译包含；生产变体跳过（不冒充）。
        val identity = try {
            ctx().assets.open("s2_build_identity.txt")
                .bufferedReader().readText()
        } catch (_: Exception) { "" }
        assumeTrue(
            "需要 isolated 变体注入",
            identity.contains("gate_or_exception_injection_included=true")
        )
        val store = freshStore()
        seedOld(store, "user-a")
        assertTrue(gateFile().createNewFile())
        try {
            val snap = store.jwAuthSnapshot()
            assertTrue(snap.available)
            assertEquals("user-a", snap.identity)
            assertEquals(null, snap.epoch)
            assertTrue("迁移失败必须置 M", snap.epochMigrationFailed)
            assertTrue(CryptoStore.epochMigrationFailed)
            assertEquals("migration_failed", snap.migrationState)
            // fail-closed：清理拒绝、凭证保留、pending 未写。
            assertEquals(
                "state_unknown",
                conditional(store, "user-a", "epoch-any")
            )
            assertEquals("user-a", store.getResult("jiaowu_user").value)
            assertFalse(store.hasPending())
        } finally {
            gateFile().delete()
        }
        // 撤注入后下次快照重试迁移成功，M 清除。
        val snap2 = store.jwAuthSnapshot()
        assertTrue(!snap2.epoch.isNullOrEmpty())
        assertEquals("epoch_present", snap2.migrationState)
        assertFalse(snap2.epochMigrationFailed)
        assertFalse(CryptoStore.epochMigrationFailed)
        assertEquals(snap2.epoch, store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).value)
        assertEquals("cleared", conditional(store, "user-a", snap2.epoch))
        log("f05 migrationFailed M=true epochNull=true refused=true retryMigrated=true cleared=true")
    }

    @Test fun f06UnreadableIdentityDefersMigration() {
        val store = freshStore()
        seedOld(store, null)
        assertTrue(
            prefs(ctx()).edit().putString("jiaowu_user", "not-encrypted").commit()
        )
        val snap = store.jwAuthSnapshot()
        assertFalse(snap.available)
        assertEquals("unavailable", snap.migrationState)
        assertFalse("身份不可读不置 M", snap.epochMigrationFailed)
        assertEquals(
            "身份不可读不迁移",
            CryptoStore.ReadStatus.NOT_FOUND,
            store.getResult(CryptoStore.KEY_JW_AUTH_EPOCH).status
        )
        log("f06 identityUnreadable unavailable=true migrationDeferred=true M=false")
    }

    @Test fun f07PresentEpochNotRemigrated() {
        val store = freshStore()
        seedOld(store, "user-a", epoch = "epoch-1")
        val snap = store.jwAuthSnapshot()
        assertEquals("epoch-1", snap.epoch)
        assertEquals("epoch_present", snap.migrationState)
        assertEquals("epoch-1", store.jwAuthSnapshot().epoch)
        log("f07 presentEpoch stable=true noRemigration=true")
    }
}
