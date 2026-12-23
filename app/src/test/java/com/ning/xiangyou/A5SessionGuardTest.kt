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
 * A5 阶段3 生产测试：直接调用生产 AuthSession / coldRestoreAllowed /
 * ShuidianClient。FakePersistence 只替代 SharedPreferences 存储层，
 * 条件提交判定与生产共用 txCommitAllowed；准入串行、gen/owner、
 * 退出终态、观察者通知均为生产逻辑。
 * 每例注明：生产函数 / 时序 / 关键断言 / 磁盘终态 / 冷启动覆盖。
 */
class A5SessionGuardTest {

    /** 存储 fake：pending+凭证 map，persistLock 语义与生产一致。 */
    class FakePersistence : TxPersistence {
        private val lock = ReentrantLock()
        var pending: String? = null
        val disk = mutableMapOf<String, String>()
        var failPending = false
        var failCommits = false
        var pendingDelayMs = 0L

        override fun readPendingTxId(): String? = lock.withLock { pending }
        override fun writePending(txId: String): Boolean = lock.withLock {
            if (pendingDelayMs > 0) Thread.sleep(pendingDelayMs)
            if (failPending) false else { pending = txId; true }
        }
        override fun commitLogin(txId: String, entries: Map<String, String?>): TxCommitResult =
            lock.withLock {
                if (!txCommitAllowed(pending, txId)) return TxCommitResult.SUPERSEDED
                if (failCommits) return TxCommitResult.FAILED
                entries.forEach { (k, v) -> if (v == null) disk.remove(k) else disk[k] = v }
                pending = null
                TxCommitResult.COMMITTED
            }
        override fun commitClear(txId: String, keys: List<String>): TxCommitResult =
            lock.withLock {
                if (!txCommitAllowed(pending, txId)) return TxCommitResult.SUPERSEDED
                if (failCommits) return TxCommitResult.FAILED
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

    private fun newSession() = AuthSession(Executors.newSingleThreadExecutor())

    private fun awaitIo(s: AuthSession) {
        val latch = CountDownLatch(1)
        s.enqueue { latch.countDown() }
        assertTrue(latch.await(5, TimeUnit.SECONDS))
    }

    // T1 jwLogout 队列提交异常：AuthSession.logout；执行器已关停；
    // 终态 submit_failed 恰好一次、pending 保留、未确认置位（冷启动 fail-closed）
    @Test fun t1_logoutSubmitFailure() {
        val io = Executors.newSingleThreadExecutor(); io.shutdown()
        val s = AuthSession(io); val p = FakePersistence()
        val results = mutableListOf<String>()
        s.logout(p, { TxCommitResult.COMMITTED }, { results.add(it) })
        assertEquals(listOf("submit_failed"), results)
        assertTrue(p.pending != null)
        assertTrue(s.persistenceUnconfirmed)
        assertFalse(coldRestoreAllowed(p.pending != null, s.persistenceUnconfirmed, true, "A", "c"))
    }

    // T1b 登录准入：pending 落盘失败不接受、gen 不推进；提交失败 pending 保留
    @Test fun t1b_acceptPendingAndSubmitFailure() {
        val s = newSession(); val p = FakePersistence(); p.failPending = true
        val genBefore = s.state().gen
        var threw = false
        try { s.accept(p) {} } catch (_: TxSubmitException) { threw = true }
        assertTrue(threw); assertEquals(genBefore, s.state().gen); assertNull(p.pending)

        val io = Executors.newSingleThreadExecutor(); io.shutdown()
        val s2 = AuthSession(io); val p2 = FakePersistence()
        threw = false
        try { s2.accept(p2) {} } catch (_: TxSubmitException) { threw = true }
        assertTrue(threw); assertTrue(p2.pending != null); assertTrue(s2.persistenceUnconfirmed)
    }

    // T2 jwLogout 清理异常：cleanup 返回 FAILED/抛异常 → cleanup_failed 恰好一次，
    // pending 保留（磁盘未清），未确认置位
    @Test fun t2_logoutCleanupFailure() {
        val s = newSession(); val p = FakePersistence()
        var r1 = ""; var calls = 0
        s.logout(p, { TxCommitResult.FAILED }, { r1 = it; calls++ }); awaitIo(s)
        assertEquals("cleanup_failed", r1); assertEquals(1, calls)
        assertTrue(p.pending != null); assertTrue(s.persistenceUnconfirmed)

        val s2 = newSession(); val p2 = FakePersistence(); var r2 = ""
        s2.logout(p2, { throw RuntimeException() }, { r2 = it }); awaitIo(s2)
        assertEquals("cleanup_failed", r2); assertTrue(p2.pending != null)

        val s3 = newSession(); val p3 = FakePersistence(); var r3 = ""
        s3.logout(p3, { tx -> p3.commitClear(tx.txId, listOf("k")) }, { r3 = it }); awaitIo(s3)
        assertEquals("success", r3); assertNull(p3.pending); assertFalse(s3.persistenceUnconfirmed)
    }

    // T3 A 写凭证后 B 被接受：A commit 被拒（不写不删），B 成为唯一 owner；
    // 磁盘终态只有 B 凭证、pending 已清
    @Test fun t3_oldTxCannotCommitAfterNewAccept() {
        val s = newSession(); val p = FakePersistence()
        p.disk["jiaowu_user"] = "old"
        val a = s.accept(p) {}; awaitIo(s)
        val b = s.accept(p) {}; awaitIo(s)
        assertEquals(TxCommitResult.SUPERSEDED,
            p.commitLogin(a.txId, mapOf("jiaowu_user" to "A")))
        assertEquals("old", p.disk["jiaowu_user"]); assertEquals(b.txId, p.pending)
        assertEquals(TxCommitResult.COMMITTED,
            p.commitLogin(b.txId, mapOf("jiaowu_user" to "B")))
        assertFalse(s.setOwner(a.gen, "A")); assertTrue(s.setOwner(b.gen, "B"))
        assertEquals("B", s.state().owner); assertEquals("B", p.disk["jiaowu_user"])
        assertNull(p.pending)
    }

    // T3b A 先 commit 成功、B 后接受、B 失败：A 凭证在磁盘但被 B pending 挡住，
    // 冷启动不得恢复 A，内存 owner 为 null
    @Test fun t3b_committedOldTxBlockedByNewPending() {
        val s = newSession(); val p = FakePersistence()
        val a = s.accept(p) {}; awaitIo(s)
        assertEquals(TxCommitResult.COMMITTED,
            p.commitLogin(a.txId, mapOf("jiaowu_user" to "A", "jiaowu_cookies" to "ca")))
        assertTrue(s.setOwner(a.gen, "A"))
        val b = s.accept(p) {}; awaitIo(s)
        assertNull(s.state().owner); assertEquals(b.txId, p.pending)
        p.failCommits = true
        assertEquals(TxCommitResult.FAILED,
            p.commitLogin(b.txId, mapOf("jiaowu_user" to "B")))
        assertEquals(b.txId, p.pending) // B pending 保留
        assertFalse(coldRestoreAllowed(true, false, true, p.disk["jiaowu_user"], p.disk["jiaowu_cookies"]))
        assertFalse(s.setOwner(a.gen, "A")) // A 不得复活为 owner
    }

    // T4 B 持久化失败：同 T3b 磁盘面，冷启动拒绝恢复 A（pending 存在即 fail-closed）
    // T5 A 清 pending 与 B 写 pending 交错：A 条件清除被拒，B pending 不动
    @Test fun t5_oldTxCannotClearNewPending() {
        val s = newSession(); val p = FakePersistence()
        val a = s.accept(p) {}; awaitIo(s)
        val b = s.accept(p) {}; awaitIo(s)
        assertEquals(TxCommitResult.SUPERSEDED, p.commitClear(a.txId, listOf("jiaowu_user")))
        assertEquals(b.txId, p.pending)
    }

    // T6 A/B/C 连续事务：仅最新 C 可 commit+setOwner
    @Test fun t6_onlyLatestTxWins() {
        val s = newSession(); val p = FakePersistence()
        val a = s.accept(p) {}; val b = s.accept(p) {}; val c = s.accept(p) {}; awaitIo(s)
        assertEquals(TxCommitResult.SUPERSEDED, p.commitLogin(a.txId, mapOf("u" to "A")))
        assertEquals(TxCommitResult.SUPERSEDED, p.commitLogin(b.txId, mapOf("u" to "B")))
        assertEquals(TxCommitResult.COMMITTED, p.commitLogin(c.txId, mapOf("u" to "C")))
        assertFalse(s.setOwner(a.gen, "A")); assertFalse(s.setOwner(b.gen, "B"))
        assertTrue(s.setOwner(c.gen, "C")); assertEquals("C", p.disk["u"])
    }

    // T7 进程在事务中途被杀：accept 后 abandon，pending 残留 → 冷启动 fail-closed；
    // 未知归属 pending（旧布尔迁移 ""）任何 commit 被拒
    @Test fun t7_killedMidTxFailClosed() {
        val s = newSession(); val p = FakePersistence()
        p.disk["jiaowu_user"] = "A"; p.disk["jiaowu_cookies"] = "ca"
        s.accept(p) {}; awaitIo(s) // 此后进程被杀，事务未完成
        assertFalse(coldRestoreAllowed(p.pending != null, false, true, "A", "ca"))
        p.pending = "" // 旧版布尔迁移
        assertEquals(TxCommitResult.SUPERSEDED, p.commitLogin("any", mapOf("u" to "X")))
        assertFalse(txCommitAllowed("", "any")); assertFalse(txCommitAllowed(null, "any"))
    }

    // T8 remember=false 冷启动：不恢复；persist 条目清除 pass/cookies
    @Test fun t8_rememberFalseColdStart() {
        assertFalse(coldRestoreAllowed(false, false, false, "A", "ca"))
        assertTrue(coldRestoreAllowed(false, false, true, "A", "ca"))
        val s = newSession(); val p = FakePersistence()
        p.disk["jiaowu_pass"] = "pw"; p.disk["jiaowu_cookies"] = "ca"
        val tx = s.accept(p) {}; awaitIo(s)
        assertEquals(TxCommitResult.COMMITTED, p.commitLogin(tx.txId, mapOf(
            "jw_remember" to "0", "jiaowu_user" to "A",
            "jiaowu_pass" to null, "jiaowu_cookies" to null)))
        assertNull(p.disk["jiaowu_pass"]); assertNull(p.disk["jiaowu_cookies"])
    }

    // T9 水电自动重登被新事务取代：快照客户端独立状态，旧写回授权被拒，
    // 共享客户端保持新事务状态，旧 openId/Cookie 不进共享
    @Test fun t9_shuidianSnapshotIsolation() {
        val shared = ShuidianClient()
        shared.restore("oidB", "B", """{"JSESSIONID":"b"}""")
        val snap = ShuidianClient()
        snap.restore("oidA", "A", """{"JSESSIONID":"a"}""")
        assertEquals("oidB", shared.openId) // 快照改动不污染共享

        val s = newSession(); val p = FakePersistence()
        val login = s.accept(p) {}; awaitIo(s); assertTrue(s.setOwner(login.gen, "A"))
        val sd0 = s.state()
        s.accept(p) {}; awaitIo(s) // 新登录/退出接受，旧自动重登失效
        var published = false
        val ok = s.enqueueIfCurrent(sd0.gen, sd0.owner) {
            shared.restore(snap.openId, "A", snap.cookieJson()); published = true
        }
        awaitIo(s)
        assertFalse(ok); assertFalse(published)
        assertEquals("oidB", shared.openId); assertEquals("B", shared.userName)
    }

    // T10/T11 rollback 观察者通知（教务/水电同生产类各一例）：
    // 版本递增、owner=null 送达；事务绑定 rollback 过期不生效
    @Test fun t10_t11_rollbackNotifiesObservers() {
        for (label in listOf("jw", "sd")) {
            val s = newSession(); val p = FakePersistence()
            val seen = mutableListOf<AuthState>()
            s.addObserver { synchronized(seen) { seen.add(it) } }
            val tx = s.accept(p) {}; awaitIo(s)
            assertTrue(s.setOwner(tx.gen, label)); awaitIo(s)
            val vBefore = s.state().version
            assertTrue(s.rollbackOwner(tx.gen)); awaitIo(s)
            assertTrue(s.state().version > vBefore); assertNull(s.state().owner)
            synchronized(seen) {
                assertTrue(seen.isNotEmpty())
                assertNull(seen.last().owner)
                assertEquals(s.state().version, seen.last().version)
            }
            assertFalse(s.rollbackOwner(tx.gen - 1)) // 过期 gen 不回滚
        }
    }

    // T12 jwLogout 被新登录取代：退出清理排队中、新登录接受 →
    // 返回 superseded、清理不执行、新事务 pending/凭证不被破坏
    @Test fun t12_logoutSupersededByNewLogin() {
        val s = newSession(); val p = FakePersistence()
        p.disk["jiaowu_user"] = "A"
        val block = CountDownLatch(1)
        s.enqueue { block.await(5, TimeUnit.SECONDS) } // 占住 FIFO
        var cleanupRan = false; var result = ""
        s.logout(p, { tx -> cleanupRan = true; p.commitClear(tx.txId, listOf("jiaowu_user")) },
            { result = it })
        val login = s.accept(p) {} // 新登录接受，gen 推进
        block.countDown(); awaitIo(s)
        assertEquals("superseded", result); assertFalse(cleanupRan)
        assertEquals(login.txId, p.pending); assertEquals("A", p.disk["jiaowu_user"])
    }

    // T13 并发两个（多个）accept：gen 唯一连续、pending 属于最大 gen 事务、
    // FIFO 任务顺序与 gen 顺序一致
    @Test fun t13_concurrentAcceptsSerialized() {
        val s = newSession(); val p = FakePersistence(); p.pendingDelayMs = 5
        val n = 8
        val txs = java.util.Collections.synchronizedList(mutableListOf<AuthTx>())
        val taskOrder = java.util.Collections.synchronizedList(mutableListOf<Long>())
        val threads = (1..n).map {
            Thread { txs.add(s.accept(p) { tx -> taskOrder.add(tx.gen) }) }
        }
        threads.forEach { it.start() }; threads.forEach { it.join(5000) }
        awaitIo(s)
        val gens = txs.map { it.gen }.sorted()
        assertEquals((gens.first() until gens.first() + n).toList(), gens)
        assertEquals(txs.maxByOrNull { it.gen }!!.txId, p.pending)
        assertEquals(gens, taskOrder.toList())
    }

    // T14 网络返回后写回授权失效 + null owner 写回拒绝（旧场景迁移）
    @Test fun t14_writebackAfterAcceptRejected() {
        val s = newSession(); val p = FakePersistence()
        val tx = s.accept(p) {}; awaitIo(s)
        var ran = false
        assertFalse(s.enqueueIfCurrent(tx.gen, null) { ran = true }); awaitIo(s)
        assertFalse(ran)
        assertTrue(s.setOwner(tx.gen, "A"))
        val old = s.state()
        s.accept(p) {}; awaitIo(s) // 新事务接受，旧网络返回写回失效
        assertFalse(s.enqueueIfCurrent(old.gen, old.owner) { ran = true }); awaitIo(s)
        assertFalse(ran)
    }

    // 旧场景迁移：任务拿到正确 tx gen、过期 setter 失败；退出后登录保留新凭证
    @Test fun legacy_taskGenAndLogoutThenLogin() {
        val s = newSession(); val p = FakePersistence()
        var seenGen = -1L
        val tx = s.accept(p) { seenGen = it.gen }; awaitIo(s)
        assertEquals(tx.gen, seenGen)
        s.accept(p) {}; awaitIo(s)
        assertFalse(s.setOwner(tx.gen, "A"))

        val s2 = newSession(); val p2 = FakePersistence()
        p2.disk["cred"] = "A"
        var result = ""
        s2.logout(p2, { t -> p2.commitClear(t.txId, listOf("cred")) }, { result = it })
        val login = s2.accept(p2) {}; awaitIo(s2)
        // 退出清理被新登录取代（superseded）或先完成，均不得删新凭证：
        assertEquals(TxCommitResult.COMMITTED, p2.commitLogin(login.txId, mapOf("cred" to "B")))
        assertEquals("B", p2.disk["cred"])
        assertTrue(result == "superseded" || result == "success")
    }

    // P0-1 退出 pending 写失败：终态 failed 恰好一次，不 bump gen、
    // 不跑清理、凭证与 owner 原样，unconfirmed 置位（审查复现例）
    @Test fun p01_logoutPendingWriteFailure() {
        val s = newSession(); val p = FakePersistence()
        p.disk["jiaowu_user"] = "A"; p.disk["jiaowu_cookies"] = "ca"
        val login = s.accept(p) {}; awaitIo(s)
        p.commitLogin(login.txId, mapOf("jiaowu_user" to "A"))
        assertTrue(s.setOwner(login.gen, "A"))
        val genBefore = s.state().gen
        p.failPending = true
        var cleanupRan = false; val results = mutableListOf<String>()
        s.logout(p, { cleanupRan = true; TxCommitResult.COMMITTED }, { results.add(it) })
        awaitIo(s)
        assertEquals(listOf("failed"), results)
        assertFalse(cleanupRan)
        assertEquals(genBefore, s.state().gen)
        assertEquals("A", s.state().owner)
        assertEquals("A", p.disk["jiaowu_user"]); assertNull(p.pending)
        assertTrue(s.persistenceUnconfirmed)
    }

    // P0-2 已授权写回不得盖新事务：旧写回已授权入队、新事务接受写 pending、
    // 写回任务执行时 pending 存在 → 认证键拒写；新事务 commit 后磁盘只有新凭证。
    // 无 pending 时写回正常落盘（机制 B 不查 gen，靠 pending 归属门控）
    @Test fun p02_authorizedWritebackBlockedByPending() {
        val s = newSession(); val p = FakePersistence()
        val a = s.accept(p) {}; awaitIo(s)
        p.commitLogin(a.txId, mapOf("jiaowu_cookies" to "ca"))
        assertTrue(s.setOwner(a.gen, "A"))
        // 无 pending：写回落盘
        assertTrue(p.writeAuthIfNoPending(mapOf("jiaowu_cookies" to "ca2")))
        assertEquals("ca2", p.disk["jiaowu_cookies"])

        val st0 = s.state()
        val block = CountDownLatch(1)
        s.enqueue { block.await(5, TimeUnit.SECONDS) } // 占住 FIFO
        var writeResult: Boolean? = null
        assertTrue(s.enqueueIfCurrent(st0.gen, st0.owner) {
            writeResult = p.writeAuthIfNoPending(mapOf("jiaowu_cookies" to "ca-old"))
        })
        val b = s.accept(p) {} // 新事务接受，pending=B，任务排在写回之后
        block.countDown(); awaitIo(s)
        assertEquals(false, writeResult) // pending 存在，旧 Cookie 拒写
        assertEquals("ca2", p.disk["jiaowu_cookies"])
        assertEquals(TxCommitResult.COMMITTED,
            p.commitLogin(b.txId, mapOf("jiaowu_cookies" to "cb")))
        assertEquals("cb", p.disk["jiaowu_cookies"]); assertNull(p.pending)
    }

    // 准入顺序：pending 先于 gen 推进可见——accept 返回时 pending 已是本 tx
    @Test fun admission_pendingBeforeGenVisible() {
        val s = newSession(); val p = FakePersistence()
        val counter = AtomicInteger(0)
        val tx = s.accept(p) { counter.incrementAndGet() }
        assertEquals(tx.txId, p.pending)
        assertEquals(tx.gen, s.state().gen); assertNull(s.state().owner)
        awaitIo(s); assertEquals(1, counter.get())
    }
}
