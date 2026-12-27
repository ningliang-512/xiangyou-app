package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * 风险7 S3 JVM 判定测试（新增，不改 A5 冻结测试）。
 * 纯判定 jwConditionalLogoutDecision 覆盖 C 表 C2/C4/C5/C6/C7/C8/C9/C12；
 * AuthSession.conditionalLogout 编排用 fake persistence 覆盖拒绝不写
 * pending、匹配先复核后写 pending 再入队、pending 失败、入队失败、
 * superseded、cleanup 失败与终态恰好一次。
 * C1（参数空）/C0（busy）在 CryptoStore 入口，由 s2b androidTest 覆盖。
 * JVM 替身只证明判定与编排顺序，不证明真实线程交错、单 commit 多键
 * 原子性或强停后磁盘结果。
 */
class S3ConditionalLogoutTest {

    private fun found(v: String) = CryptoStore.ReadResult(CryptoStore.ReadStatus.FOUND, v)
    private val notFound = CryptoStore.ReadResult(CryptoStore.ReadStatus.NOT_FOUND, null)
    private val error = CryptoStore.ReadResult(CryptoStore.ReadStatus.ERROR, null)

    private fun decide(
        m: Boolean = false,
        p: Boolean = false,
        u: Boolean = false,
        i: CryptoStore.ReadResult = found("user-a"),
        e: CryptoStore.ReadResult = found("epoch-1"),
        ei: String = "user-a",
        ee: String = "epoch-1"
    ): String? = jwConditionalLogoutDecision(m, p, u, i, e, ei, ee)

    // ---- C 表纯判定 ----

    @Test fun c9MatchReturnsNull() {
        assertNull(decide())
    }

    @Test fun c2PendingOrUnconfirmed() {
        assertEquals("native_pending", decide(p = true))
        assertEquals("native_pending", decide(u = true))
        assertEquals("native_pending", decide(p = true, u = true))
    }

    @Test fun c12MigrationFailedBeatsPending() {
        assertEquals("state_unknown", decide(m = true))
        assertEquals("state_unknown", decide(m = true, p = true))
        assertEquals("state_unknown", decide(m = true, u = true))
    }

    @Test fun c4IdentityReadError() {
        assertEquals("state_unknown", decide(i = error))
    }

    @Test fun c5EpochMissingOrError() {
        assertEquals("state_unknown", decide(e = notFound))
        assertEquals("state_unknown", decide(e = error))
        // 无身份且无代际号：先 C5，不走 C6
        assertEquals("state_unknown", decide(i = notFound, e = notFound))
        assertEquals("state_unknown", decide(i = notFound, e = error))
    }

    @Test fun c6NoCredentialsEpochValid() {
        assertEquals("no_credentials", decide(i = notFound))
    }

    @Test fun c7IdentityMismatch() {
        assertEquals("state_changed", decide(ei = "user-b"))
        // 严格相等：大小写/空白不归一化
        assertEquals("state_changed", decide(ei = "USER-A"))
        assertEquals("state_changed", decide(ei = " user-a"))
    }

    @Test fun c8EpochMismatchSameIdentity() {
        assertEquals("state_changed", decide(ee = "epoch-2"))
    }

    @Test fun bothMismatchStillStateChanged() {
        assertEquals("state_changed", decide(ei = "user-b", ee = "epoch-2"))
    }

    @Test fun webUnverifiedIsOrdinaryIdentity() {
        assertNull(decide(i = found("web-unverified"), ei = "web-unverified"))
        assertEquals("state_changed", decide(i = found("web-unverified"), ei = "user-a"))
    }

    // ---- AuthSession.conditionalLogout 编排 ----

    /** 记录事件顺序的 fake：pending+凭证 map，persistLock 语义与生产一致。 */
    class FakePersistence : TxPersistence {
        private val lock = ReentrantLock()
        var pending: String? = null
        val disk = mutableMapOf("jiaowu_user" to "user-a", "jiaowu_pass" to "synthetic")
        var failPending = false
        var failClear = false
        val events = mutableListOf<String>()

        override fun readPendingTxId(): String? = lock.withLock { pending }
        override fun writePending(txId: String): Boolean = lock.withLock {
            events.add("writePending")
            if (failPending) false else { pending = txId; true }
        }
        override fun commitLogin(txId: String, entries: Map<String, String?>): TxCommitResult =
            lock.withLock {
                if (!txCommitAllowed(pending, txId)) return TxCommitResult.SUPERSEDED
                entries.forEach { (k, v) -> if (v == null) disk.remove(k) else disk[k] = v }
                pending = null
                TxCommitResult.COMMITTED
            }
        override fun commitClear(txId: String, keys: List<String>): TxCommitResult =
            lock.withLock {
                events.add("commitClear")
                if (!txCommitAllowed(pending, txId)) return TxCommitResult.SUPERSEDED
                if (failClear) return TxCommitResult.FAILED
                keys.forEach { disk.remove(it) }
                pending = null
                TxCommitResult.COMMITTED
            }
        override fun writeAuthIfNoPending(entries: Map<String, String?>): Boolean =
            lock.withLock {
                if (pending != null) return false
                entries.forEach { (k, v) -> if (v == null) disk.remove(k) else disk[k] = v }
                true
            }
    }

    private fun awaitTerminal(latch: CountDownLatch) {
        assertTrue("终态超时", latch.await(10, TimeUnit.SECONDS))
    }

    @Test fun rejectionWritesNoPendingKeepsGenAndCredentials() {
        val io = Executors.newSingleThreadExecutor()
        try {
            val session = AuthSession(io)
            val fake = FakePersistence()
            val genBefore = session.state().gen
            val results = mutableListOf<String>()
            session.conditionalLogout(
                persistence = fake,
                persistLock = ReentrantLock(),
                decide = { fake.events.add("decide"); "state_changed" },
                cleanup = { tx -> fake.commitClear(tx.txId, listOf("jiaowu_user")) },
                onResult = { results.add(it) }
            )
            assertEquals(listOf("state_changed"), results)
            assertEquals(listOf("decide"), fake.events) // 无 writePending、无清理
            assertNull(fake.pending)
            assertEquals(genBefore, session.state().gen)
            assertEquals("user-a", fake.disk["jiaowu_user"])
        } finally {
            io.shutdownNow()
        }
    }

    @Test fun decideExceptionIsStateUnknownNoPending() {
        val io = Executors.newSingleThreadExecutor()
        try {
            val session = AuthSession(io)
            val fake = FakePersistence()
            val results = mutableListOf<String>()
            session.conditionalLogout(
                persistence = fake,
                persistLock = ReentrantLock(),
                decide = { throw RuntimeException("synthetic read failure") },
                cleanup = { TxCommitResult.COMMITTED },
                onResult = { results.add(it) }
            )
            assertEquals(listOf("state_unknown"), results)
            assertTrue(fake.events.isEmpty())
            assertNull(fake.pending)
        } finally {
            io.shutdownNow()
        }
    }

    @Test fun matchDecidesThenWritesPendingThenClearsExactlyOnce() {
        val io = Executors.newSingleThreadExecutor()
        try {
            val session = AuthSession(io)
            val fake = FakePersistence()
            val genBefore = session.state().gen
            val latch = CountDownLatch(1)
            val resultCount = AtomicInteger(0)
            var result: String? = null
            session.conditionalLogout(
                persistence = fake,
                persistLock = ReentrantLock(),
                decide = { fake.events.add("decide"); null },
                cleanup = { tx -> fake.commitClear(tx.txId, listOf("jiaowu_user", "jiaowu_pass")) },
                onResult = { result = it; resultCount.incrementAndGet(); latch.countDown() }
            )
            awaitTerminal(latch)
            // 给恰好一次留出误报窗口
            Thread.sleep(200)
            assertEquals("cleared", result)
            assertEquals(1, resultCount.get())
            assertEquals(listOf("decide", "writePending", "commitClear"), fake.events)
            assertNull(fake.pending)
            assertTrue(fake.disk.isEmpty())
            assertEquals(genBefore + 1, session.state().gen)
            assertNull(session.state().owner)
            assertFalse(session.persistenceUnconfirmed)
        } finally {
            io.shutdownNow()
        }
    }

    @Test fun pendingWriteFailureIsFailedNoGenAdvanceNoCleanup() {
        val io = Executors.newSingleThreadExecutor()
        try {
            val session = AuthSession(io)
            val fake = FakePersistence().apply { failPending = true }
            val genBefore = session.state().gen
            val results = mutableListOf<String>()
            session.conditionalLogout(
                persistence = fake,
                persistLock = ReentrantLock(),
                decide = { null },
                cleanup = { tx -> fake.commitClear(tx.txId, listOf("jiaowu_user")) },
                onResult = { results.add(it) }
            )
            assertEquals(listOf("failed"), results)
            assertEquals(genBefore, session.state().gen)
            assertEquals("user-a", fake.disk["jiaowu_user"])
            assertTrue(session.persistenceUnconfirmed)
        } finally {
            io.shutdownNow()
        }
    }

    @Test fun enqueueFailureIsSubmitFailedPendingRetained() {
        val io = Executors.newSingleThreadExecutor()
        io.shutdown() // io.execute 抛 RejectedExecutionException
        val session = AuthSession(io)
        val fake = FakePersistence()
        val results = mutableListOf<String>()
        session.conditionalLogout(
            persistence = fake,
            persistLock = ReentrantLock(),
            decide = { null },
            cleanup = { tx -> fake.commitClear(tx.txId, listOf("jiaowu_user")) },
            onResult = { results.add(it) }
        )
        assertEquals(listOf("submit_failed"), results)
        assertTrue("pending 应保留", fake.pending != null)
        assertEquals("user-a", fake.disk["jiaowu_user"])
        assertTrue(session.persistenceUnconfirmed)
    }

    @Test fun cleanupFailureIsCleanupFailedPendingRetained() {
        val io = Executors.newSingleThreadExecutor()
        try {
            val session = AuthSession(io)
            val fake = FakePersistence().apply { failClear = true }
            val latch = CountDownLatch(1)
            var result: String? = null
            session.conditionalLogout(
                persistence = fake,
                persistLock = ReentrantLock(),
                decide = { null },
                cleanup = { tx -> fake.commitClear(tx.txId, listOf("jiaowu_user")) },
                onResult = { result = it; latch.countDown() }
            )
            awaitTerminal(latch)
            assertEquals("cleanup_failed", result)
            assertTrue(fake.pending != null)
            assertEquals("user-a", fake.disk["jiaowu_user"])
            assertTrue(session.persistenceUnconfirmed)
        } finally {
            io.shutdownNow()
        }
    }

    @Test fun supersededByNewerTxDoesNotDelete() {
        val io = Executors.newSingleThreadExecutor()
        try {
            val session = AuthSession(io)
            val fake = FakePersistence()
            // 占住 FIFO，确保条件清理任务排队期间新事务推进 gen
            val gate = CountDownLatch(1)
            val entered = CountDownLatch(1)
            io.execute { entered.countDown(); gate.await(10, TimeUnit.SECONDS) }
            assertTrue(entered.await(10, TimeUnit.SECONDS))
            val latch = CountDownLatch(1)
            var result: String? = null
            session.conditionalLogout(
                persistence = fake,
                persistLock = ReentrantLock(),
                decide = { null },
                cleanup = { tx -> fake.commitClear(tx.txId, listOf("jiaowu_user")) },
                onResult = { result = it; latch.countDown() }
            )
            // 新登录事务取代：pending 被新 txId 覆盖，gen 再推进
            val loginDone = CountDownLatch(1)
            session.accept(fake) { loginDone.countDown() }
            gate.countDown()
            awaitTerminal(latch)
            assertTrue(loginDone.await(10, TimeUnit.SECONDS))
            assertEquals("superseded", result)
            assertEquals("user-a", fake.disk["jiaowu_user"])
            assertFalse(fake.events.contains("commitClear"))
        } finally {
            io.shutdownNow()
        }
    }
}
