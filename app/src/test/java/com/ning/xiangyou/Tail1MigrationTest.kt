package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 风险7尾巴1 JVM 测试：升级迁移判定（jwEpochMigrationAction）
 * 与迁移成功/失败后的快照组装口径。只构造输入值；真实
 * SharedPreferences commit、Keystore 加密与失败注入由 s2b
 * 设备测试（Tail1MigrationDeviceTest，isolated 变体）覆盖。
 */
class Tail1MigrationTest {

    private fun found(v: String) = CryptoStore.ReadResult(CryptoStore.ReadStatus.FOUND, v)
    private val notFound = CryptoStore.ReadResult(CryptoStore.ReadStatus.NOT_FOUND, null)
    private val error = CryptoStore.ReadResult(CryptoStore.ReadStatus.ERROR, null)

    private fun action(
        m: Boolean = false,
        i: CryptoStore.ReadResult = found("user-a"),
        e: CryptoStore.ReadResult = notFound
    ) = jwEpochMigrationAction(m, i, e)

    @Test fun presentEpochNoMigration() {
        assertEquals(
            JwEpochMigrationAction.NOT_NEEDED,
            action(e = found("epoch-1"))
        )
        // 无凭证但代际号有效：同样无需迁移。
        assertEquals(
            JwEpochMigrationAction.NOT_NEEDED,
            action(i = notFound, e = found("epoch-1"))
        )
    }

    @Test fun oldDataMissingEpochMigrates() {
        // 升级旧数据：有凭证无代际号。
        assertEquals(JwEpochMigrationAction.MIGRATE, action())
        // 无凭证无代际号：迁移使 EN 恢复能拿到快照代际号。
        assertEquals(
            JwEpochMigrationAction.MIGRATE,
            action(i = notFound)
        )
    }

    @Test fun corruptOrEmptyEpochMigrates() {
        // 旧格式损坏：代际号不可读/为空，覆盖写入不损失凭证。
        assertEquals(JwEpochMigrationAction.MIGRATE, action(e = error))
        assertEquals(JwEpochMigrationAction.MIGRATE, action(e = found("")))
        assertEquals(
            JwEpochMigrationAction.MIGRATE,
            action(i = notFound, e = error)
        )
    }

    @Test fun migrationFailedRetriesEvenIfEpochInMemory() {
        // 上次 commit 失败后内存中可能已有未落盘代际号：
        // M=true 时必须重试迁移，不得据内存值认为已迁移。
        assertEquals(
            JwEpochMigrationAction.MIGRATE,
            action(m = true, e = found("epoch-unconfirmed"))
        )
        assertEquals(JwEpochMigrationAction.MIGRATE, action(m = true))
    }

    @Test fun unreadableIdentityDefers() {
        // 身份不可读：不迁移、不置 M，快照 unavailable fail-closed。
        assertEquals(
            JwEpochMigrationAction.DEFER_IDENTITY_UNREADABLE,
            action(i = error)
        )
        assertEquals(
            JwEpochMigrationAction.DEFER_IDENTITY_UNREADABLE,
            action(i = found(""))
        )
        assertEquals(
            JwEpochMigrationAction.DEFER_IDENTITY_UNREADABLE,
            action(m = true, i = error, e = found("epoch-1"))
        )
    }

    @Test fun snapshotAfterMigrationSuccess() {
        val s = assembleJwAuthSnapshot(
            migrationFailed = false,
            pendingPresent = false,
            persistenceUnconfirmed = false,
            identity = found("user-a"),
            epoch = found("epoch-migrated")
        )
        assertTrue(s.available)
        assertEquals("epoch-migrated", s.epoch)
        assertEquals("epoch_present", s.migrationState)
        assertFalse(s.epochMigrationFailed)
    }

    @Test fun snapshotAfterMigrationFailureFailClosed() {
        // C13：迁移 commit 失败置 M，快照隐藏代际号。
        val s = assembleJwAuthSnapshot(
            migrationFailed = true,
            pendingPresent = false,
            persistenceUnconfirmed = false,
            identity = found("user-a"),
            epoch = notFound
        )
        assertTrue(s.available)
        assertEquals("user-a", s.identity)
        assertNull(s.epoch)
        assertTrue(s.epochMigrationFailed)
        assertEquals("migration_failed", s.migrationState)
        // 准入侧同口径：M=true 条件/恢复清理一律 state_unknown。
        assertEquals(
            "state_unknown",
            jwConditionalLogoutDecision(
                migrationFailed = true,
                pendingPresent = false,
                persistenceUnconfirmed = false,
                identity = found("user-a"),
                epoch = found("epoch-unconfirmed"),
                expectedIdentity = "user-a",
                expectedEpoch = "epoch-unconfirmed"
            )
        )
    }
}
