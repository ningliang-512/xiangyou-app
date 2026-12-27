package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 风险7 S5 JVM 测试：一致性快照组装判定（assembleJwAuthSnapshot，
 * rev8 4.4）。只构造输入值，不代表 Android SharedPreferences
 * 平台行为；persistLock 内同次读取与 Bridge 字段形态由 s2b
 * 设备测试覆盖。尾巴1 迁移判定见 Tail1MigrationTest 与设备
 * 测试；本测试只证明组装口径（含防御性 epoch_missing 组装）。
 */
class S5SnapshotTest {

    private fun found(v: String) = CryptoStore.ReadResult(CryptoStore.ReadStatus.FOUND, v)
    private val notFound = CryptoStore.ReadResult(CryptoStore.ReadStatus.NOT_FOUND, null)
    private val error = CryptoStore.ReadResult(CryptoStore.ReadStatus.ERROR, null)

    private fun snap(
        m: Boolean = false,
        p: Boolean = false,
        u: Boolean = false,
        i: CryptoStore.ReadResult = found("user-a"),
        e: CryptoStore.ReadResult = found("epoch-1"),
        readError: Boolean = false
    ) = assembleJwAuthSnapshot(m, p, u, i, e, readError)

    @Test fun presentIdentityAndEpoch() {
        val s = snap(p = true, u = true)
        assertTrue(s.available)
        assertEquals("user-a", s.identity)
        assertFalse(s.noCredentials)
        assertEquals("epoch-1", s.epoch)
        assertTrue(s.pendingPresent)
        assertTrue(s.persistenceUnconfirmed)
        assertFalse(s.epochMigrationFailed)
        assertEquals("epoch_present", s.migrationState)
    }

    @Test fun epochMissingAssemblesFailClosed() {
        // 组装层防御口径：E 缺失直接组装时 epoch=null，fail-closed。
        // 生产路径上旧数据先经快照迁移，组装收到的是迁移后 E。
        val s = snap(e = notFound)
        assertTrue(s.available)
        assertEquals("user-a", s.identity)
        assertNull(s.epoch)
        assertEquals("epoch_missing", s.migrationState)
    }

    @Test fun noCredentialsWithAndWithoutEpoch() {
        val withEpoch = snap(i = notFound)
        assertTrue(withEpoch.available)
        assertNull(withEpoch.identity)
        assertTrue(withEpoch.noCredentials)
        assertEquals("epoch-1", withEpoch.epoch)
        val without = snap(i = notFound, e = notFound)
        assertTrue(without.available)
        assertTrue(without.noCredentials)
        assertNull(without.epoch)
        assertEquals("epoch_missing", without.migrationState)
    }

    @Test fun migrationFailedHidesEpoch() {
        val s = snap(m = true)
        assertTrue(s.available)
        assertEquals("user-a", s.identity)
        assertNull("M 置位时代际号不可信必须为 null", s.epoch)
        assertTrue(s.epochMigrationFailed)
        assertEquals("migration_failed", s.migrationState)
    }

    @Test fun identityOrEpochErrorUnavailable() {
        for (s in listOf(snap(i = error), snap(e = error), snap(readError = true))) {
            assertFalse(s.available)
            assertNull(s.identity)
            assertNull(s.epoch)
            assertFalse("不可用时不得推断无凭证", s.noCredentials)
            assertEquals("unavailable", s.migrationState)
        }
    }

    @Test fun emptyIdentityOrEpochUnavailable() {
        assertFalse(snap(i = found("")).available)
        assertFalse(snap(e = found("")).available)
    }

    @Test fun unavailableKeepsLiteralPendingUnconfirmed() {
        // P/U 不强置 true：既有 JS 启动自动恢复以 P/U 触发，
        // 强置会误触发无条件退出；S6 须先查 available。
        val s = snap(i = error, p = false, u = false)
        assertFalse(s.available)
        assertFalse(s.pendingPresent)
        assertFalse(s.persistenceUnconfirmed)
        val s2 = snap(i = error, p = true, u = true)
        assertTrue(s2.pendingPresent)
        assertTrue(s2.persistenceUnconfirmed)
    }

    @Test fun webUnverifiedIsOrdinaryIdentity() {
        val s = snap(i = found("web-unverified"))
        assertTrue(s.available)
        assertEquals("web-unverified", s.identity)
        assertFalse(s.noCredentials)
    }
}
