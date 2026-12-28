package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * 风险7 S4 JVM 判定测试：R 表纯判定（jwRecoveryCleanupDecision）
 * R2–R12/R15、来源转换（jwOriginAfterCommit）、LEGACY 判定
 * （jwLegacyOrigin）。R1/R0 在准入入口、R13/R14 在编排终态，
 * 由 s2b 设备测试与 S3 编排测试覆盖。替身只构造输入值，
 * 不代表 Android SharedPreferences 平台行为。
 */
class S4RecoveryCleanupTest {

    private fun found(v: String) = CryptoStore.ReadResult(CryptoStore.ReadStatus.FOUND, v)
    private val notFound = CryptoStore.ReadResult(CryptoStore.ReadStatus.NOT_FOUND, null)
    private val error = CryptoStore.ReadResult(CryptoStore.ReadStatus.ERROR, null)

    private fun decide(
        m: Boolean = false,
        p: Boolean = true,
        u: Boolean = false,
        i: CryptoStore.ReadResult = found("user-a"),
        e: CryptoStore.ReadResult = found("epoch-1"),
        ei: String? = "user-a",
        ee: String = "epoch-1",
        en: Boolean = false,
        origin: JwPendingOrigin = JwPendingOrigin.UNKNOWN,
        txMismatch: Boolean = false
    ): String? = jwRecoveryCleanupDecision(m, p, u, i, e, ei, ee, en, origin, txMismatch)

    @Test fun r10MatchWithCredentials() {
        assertNull(decide())
        // 来源 LOGIN/LOGOUT/LEGACY/UNKNOWN 本身不拒绝
        for (o in listOf(
            JwPendingOrigin.LOGIN, JwPendingOrigin.LOGOUT,
            JwPendingOrigin.LEGACY, JwPendingOrigin.UNKNOWN
        )) assertNull("origin=$o", decide(origin = o))
    }

    @Test fun r12MatchNoCredentials() {
        assertNull(decide(i = notFound, ei = null, en = true))
    }

    @Test fun r2MigrationFailedBeatsUnconfirmed() {
        assertEquals("state_unknown", decide(m = true, u = true))
        assertEquals("state_unknown", decide(m = true))
    }

    @Test fun r3ReadError() {
        assertEquals("state_unknown", decide(i = error))
        assertEquals("state_unknown", decide(e = error))
        assertEquals("state_unknown", decide(i = notFound, e = error, ei = null, en = true))
    }

    @Test fun r4UnconfirmedExplicitCleanupAllowed() {
        // ning 2026-12-28：显式点击清理时 U 不再一律拒绝，
        // 身份+代际号双匹配即可走新清理事务重新确定磁盘状态；
        // 身份已变仍拒绝。启动自动恢复由 JS 门控，不在此判定。
        assertNull(decide(u = true))
        assertNull(decide(u = true, p = false, origin = JwPendingOrigin.NONE))
        assertEquals("state_changed", decide(u = true, i = found("user-b")))
    }

    @Test fun r5NoLongerPending() {
        assertEquals("no_longer_pending", decide(p = false))
        assertEquals("no_longer_pending", decide(p = false, i = notFound, ei = null, en = true))
    }

    @Test fun r6SnapshotNoCredentialsNowHas() {
        assertEquals("state_changed", decide(ei = null, en = true))
    }

    @Test fun r6aSnapshotHasCredentialsNowNone() {
        assertEquals("state_changed", decide(i = notFound))
    }

    @Test fun r7IdentityMismatch() {
        assertEquals("state_changed", decide(i = found("user-b")))
        // web-unverified 为普通身份
        assertNull(decide(i = found("web-unverified"), ei = "web-unverified"))
        assertEquals("state_changed", decide(i = found("web-unverified"), ei = "user-a"))
    }

    @Test fun r8EpochMismatchOrMissing() {
        assertEquals("state_changed", decide(e = found("epoch-2")))
        // E 缺失无法证明同代际（迁移未实施）→ state_unknown
        assertEquals("state_unknown", decide(e = notFound))
    }

    @Test fun r9OriginContradiction() {
        assertEquals("state_unknown", decide(origin = JwPendingOrigin.NONE))
        assertEquals(
            "state_unknown",
            decide(origin = JwPendingOrigin.LOGOUT, txMismatch = true)
        )
        assertEquals(
            "state_unknown",
            decide(i = notFound, ei = null, en = true, origin = JwPendingOrigin.NONE)
        )
    }

    @Test fun r11NoCredentialsEpochMismatchOrMissing() {
        assertEquals(
            "state_changed",
            decide(i = notFound, e = found("epoch-2"), ei = null, en = true)
        )
        assertEquals(
            "state_changed",
            decide(i = notFound, e = notFound, ei = null, en = true)
        )
    }

    @Test fun originAfterCommitTransitions() {
        assertEquals(
            JwPendingOrigin.NONE,
            jwOriginAfterCommit(TxCommitResult.COMMITTED, JwPendingOrigin.LOGIN)
        )
        assertEquals(
            JwPendingOrigin.NONE,
            jwOriginAfterCommit(TxCommitResult.COMMITTED, JwPendingOrigin.LOGOUT)
        )
        assertEquals(
            JwPendingOrigin.UNKNOWN,
            jwOriginAfterCommit(TxCommitResult.FAILED, JwPendingOrigin.LOGIN)
        )
        // SUPERSEDED 保持原值
        for (o in JwPendingOrigin.values()) {
            assertEquals(o, jwOriginAfterCommit(TxCommitResult.SUPERSEDED, o))
        }
    }

    @Test fun legacyJudgement() {
        assertEquals(
            JwPendingOrigin.LEGACY,
            jwLegacyOrigin(JwPendingOrigin.UNKNOWN, hasTxPending = false, hasLegacyPending = true)
        )
        // jw_tx_pending 存在时不记 LEGACY
        assertEquals(
            JwPendingOrigin.UNKNOWN,
            jwLegacyOrigin(JwPendingOrigin.UNKNOWN, hasTxPending = true, hasLegacyPending = true)
        )
        // 无 pending 保持 UNKNOWN，不据此记 NONE
        assertEquals(
            JwPendingOrigin.UNKNOWN,
            jwLegacyOrigin(JwPendingOrigin.UNKNOWN, hasTxPending = false, hasLegacyPending = false)
        )
        // 已有 LOGIN/LOGOUT 不被旧版键改写
        assertEquals(
            JwPendingOrigin.LOGIN,
            jwLegacyOrigin(JwPendingOrigin.LOGIN, hasTxPending = false, hasLegacyPending = true)
        )
        assertEquals(
            JwPendingOrigin.LOGOUT,
            jwLegacyOrigin(JwPendingOrigin.LOGOUT, hasTxPending = false, hasLegacyPending = true)
        )
    }
}
