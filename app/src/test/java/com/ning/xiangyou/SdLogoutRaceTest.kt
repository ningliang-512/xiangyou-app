package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class SdLogoutRaceTest {
    private fun awaitIo() {
        val latch = CountDownLatch(1)
        CryptoStore.enqueue { latch.countDown() }
        latch.await(5, TimeUnit.SECONDS)
    }

    @Test fun logoutThenLoginKeepsNewCred() {
        var cred: String? = "A"
        CryptoStore.sdLogoutCommit({ cred = null; true }, {})
        CryptoStore.sdCommitPoint("B")
        CryptoStore.enqueue { cred = "B" }
        awaitIo()
        assertEquals("B", cred)
    }

    @Test fun loginThenLogoutClears() {
        var cred: String? = null
        CryptoStore.sdCommitPoint("B")
        CryptoStore.enqueue { cred = "B" }
        CryptoStore.sdLogoutCommit({ cred = null; true }, {})
        awaitIo()
        assertNull(cred)
    }

    @Test fun nullOwnerWritebackRejected() {
        val st = CryptoStore.jwAccept { }
        var ran = false
        val ok = CryptoStore.enqueueJwIfCurrent(st.gen, null) { ran = true }
        awaitIo()
        assertEquals(false, ok); assertEquals(false, ran)
    }

    @Test fun oldWritebackRejectedAfterAccept() {
        val tx = CryptoStore.jwAccept { }; CryptoStore.jwSetOwner(tx.gen, "A")
        val old = CryptoStore.jwState()
        CryptoStore.jwAccept { }  // 新登录接受，旧授权失效
        var ran = false
        val ok = CryptoStore.enqueueJwIfCurrent(old.gen, old.owner) { ran = true }
        awaitIo()
        assertEquals(false, ok); assertEquals(false, ran)
    }

    @Test fun taskReceivesTxGenAndStaleSetterFails() {
        var seenGen = -1L
        val tx = CryptoStore.jwAccept { seenGen = it.gen }
        awaitIo()
        assertEquals(tx.gen, seenGen)
        CryptoStore.jwAccept { }
        assertEquals(false, CryptoStore.jwSetOwner(tx.gen, "A"))
    }

    @Test fun staleCleanupSkippedAfterNewLogin() {
        var cred: String? = "A"
        // 旧退出清理入队后、新登录提交（gen bump），清理执行时应跳过
        CryptoStore.sdLogoutCommit({ cred = null; true }, {})
        CryptoStore.sdCommitPoint("B")
        awaitIo()
        assertEquals("A", cred) // 清理被取消，未误删（新凭证写回随后覆盖）
    }
}
