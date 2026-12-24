package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 条件清理状态表的纯判定测试。
 * 只覆盖 jwConditionalDecide 的分支，不证明原生锁顺序、commit 原子性或真实并发。
 */
class JwConditionalCleanupTest {

    private fun decide(
        ei: String? = "A",
        ee: String? = "e1",
        migrationFailed: Boolean = false,
        pendingReadFailed: Boolean = false,
        pending: Boolean = false,
        unconfirmed: Boolean = false,
        identityReadFailed: Boolean = false,
        identityPresent: Boolean = true,
        identity: String? = "A",
        epochReadFailed: Boolean = false,
        epochPresent: Boolean = true,
        epoch: String? = "e1",
        epochTrusted: Boolean = true,
    ) = jwConditionalDecide(
        ei, ee, migrationFailed, pendingReadFailed, pending, unconfirmed,
        identityReadFailed, identityPresent, identity,
        epochReadFailed, epochPresent, epoch, epochTrusted
    )

    @Test fun c1_emptyExpectedIdentityIsUnknown() {
        assertEquals("state_unknown", decide(ei = ""))
        assertEquals("state_unknown", decide(ei = null))
    }

    @Test fun c1_emptyExpectedEpochIsUnknown() {
        assertEquals("state_unknown", decide(ee = ""))
        assertEquals("state_unknown", decide(ee = null))
    }

    @Test fun c2_pendingOrUnconfirmedIsNativePending() {
        assertEquals("native_pending", decide(pending = true))
        assertEquals("native_pending", decide(unconfirmed = true))
    }

    @Test fun c3_pendingReadFailureIsUnknown() {
        assertEquals("state_unknown", decide(pendingReadFailed = true, pending = true))
    }

    @Test fun c4_identityReadFailureIsUnknown() {
        assertEquals("state_unknown", decide(identityReadFailed = true, identityPresent = false, identity = null))
    }

    @Test fun c5_missingOrUntrustedEpochIsUnknown() {
        assertEquals("state_unknown", decide(epochPresent = false, epoch = null, epochTrusted = false))
        assertEquals("state_unknown", decide(epochReadFailed = true, epochTrusted = false, epoch = null))
        assertEquals("state_unknown", decide(epochTrusted = false))
    }

    @Test fun c6_noIdentityWithValidEpochIsNoCredentials() {
        assertEquals("no_credentials", decide(identityPresent = false, identity = null))
    }

    @Test fun c7_identityMismatchIsStateChanged() {
        assertEquals("state_changed", decide(identity = "B"))
    }

    @Test fun c8_sameIdentityDifferentEpochIsStateChanged() {
        assertEquals("state_changed", decide(epoch = "e2"))
    }

    @Test fun c9_fullMatchProceeds() {
        assertEquals("match", decide())
    }

    @Test fun c9_webUnverifiedIsComparedExactly() {
        assertEquals("match", decide(ei = "web-unverified", identity = "web-unverified"))
        assertEquals("state_changed", decide(ei = "2026001", identity = "web-unverified"))
    }

    @Test fun c12_migrationFailedBeatsPendingAndUnconfirmed() {
        assertEquals("state_unknown", decide(migrationFailed = true, pending = true, unconfirmed = true))
        assertEquals("state_unknown", decide(migrationFailed = true, epochTrusted = false, epochPresent = true, epoch = "e1"))
    }

    @Test fun c13_migrationFailureIsUnknownEvenIfEpochWouldMatch() {
        assertEquals("state_unknown", decide(migrationFailed = true))
    }

    @Test fun comparisonIsStrictAndDoesNotTrim() {
        assertEquals("state_changed", decide(ei = "A", identity = "A "))
        assertEquals("state_changed", decide(ee = "e1", epoch = "E1"))
    }

    @Test fun c12_priorityDocumentedAgainstNativePending() {
        // 迁移失败时不得返回 native_pending，否则 JS 会进入分支 1A。
        val r = decide(migrationFailed = true, pending = true)
        assertEquals("state_unknown", r)
        assertFalse(r == "native_pending")
        assertTrue(r != "match")
    }
}
