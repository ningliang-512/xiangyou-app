package com.ning.xiangyou

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.concurrent.withLock

/**
 * 凭证只存本机：AES-256-GCM，密钥在 Android Keystore 里不出设备。
 * SharedPreferences 里只有密文 + IV（pending 事务标记为明文 txId，非敏感）。
 */
data class AuthState(val gen: Long, val owner: String?, val version: Long)

class CryptoStore(context: Context) {

    private val prefs = context.getSharedPreferences("secure_store", Context.MODE_PRIVATE)

    init {
        // 启动时只读独立记录，不清除。存在或不可读则恢复本侧未确认。
        UnconfirmedRecords.bind(context.filesDir)
        S2Diag.safe { S2Diag.bind(context.filesDir) }
        S2Diag.safe { S2VariantHooks.bind(context.filesDir) }
        // S2 rev2 第 5 项：启动时、恢复判断之前，分别记录会话标志和独立记录状态（只读）。
        S2Diag.recordStartup("CryptoStore.init")
        // 启动恢复会据此标记未确认。独立记录的读取放进 persistLock，避免读到 clear() 尚未结束的瞬时状态。
        persistLock.withLock {
            if (UnconfirmedRecords.jwUnconfirmed()) jwSession.markPersistenceUnconfirmed()
            if (UnconfirmedRecords.sdUnconfirmed()) sdSession.markPersistenceUnconfirmed()
        }
    }

    /**
     * 教务认证互斥门控：原生登录（后台线程）、网页登录（UI 线程回调）、退出
     * 共享 ChaoxingClient 与本存储，任一时刻只允许一个完整认证过程进行。
     * Bridge 与 JwWebLogin 共用 MainActivity 传入的同一 CryptoStore 实例，
     * 故门控放这里。用状态门控而非线程锁：网页登录跨异步回调持有，
     * 不能阻塞 UI 线程。忙时新请求直接失败，不排队、不交错写凭证。
     * 注：门控是第一道防线，事务 pending/gen 机制（AuthSession）是
     * 门控被绕过/未来改动时仍成立的第二道保证。
     */
    fun tryBeginJwAuth(): Boolean = jwAuthBusy.compareAndSet(false, true)

    fun endJwAuth() {
        jwAuthBusy.set(false)
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(
                ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    private fun encrypt(value: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
        val ct = Base64.encodeToString(
            cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP
        )
        return "$iv:$ct"
    }

    fun put(name: String, value: String?) {
        if (value == null) {
            val ed = prefs.edit().remove(name)
            s2ApplyObserved("put", name, ed)
            return
        }
        val ed = prefs.edit().putString(name, encrypt(value))
        s2ApplyObserved("put", name, ed)
    }

    /**
     * S2 rev2 第 6 项：记录 put()/clear() 在 apply() 调用之前与 apply() 返回之后。
     * 门控点（仅隔离测试变体）也只在这两个位置。不记录写入内容。不改变 apply() 的行为与异常传播。
     */
    private fun s2ApplyObserved(entry: String, name: String, ed: android.content.SharedPreferences.Editor) {
        val side = s2SideOfKey(name)
        S2Diag.record(side, entry, "apply_before", "BEFORE_APPLY", "key=" + name)
        S2VariantHooks.gate("apply_before", side, entry)
        try {
            ed.apply()
        } catch (t: Throwable) {
            S2Diag.record(side, entry, "apply_after", "EXCEPTION", "key=" + name + " exception=" + t.javaClass.name)
            throw t
        }
        S2Diag.record(side, entry, "apply_after", "RETURNED", "key=" + name)
        S2VariantHooks.gate("apply_after", side, entry)
    }

    private fun s2SideOfKey(name: String): String = when {
        name.startsWith("jiaowu_") || name.startsWith("jw_") -> "jw"
        name.startsWith("shuidian_") || name.startsWith("sd_") -> "sd"
        else -> "-"
    }

    /**
     * 同步落盘版（commit）：退出意图标记与凭证清除用。
     * apply() 只保证内存更新、磁盘异步，进程被杀可能丢失删除；
     * 退出路径是低频操作，同步写盘的代价可接受。返回是否落盘成功。
     */
    fun putSync(name: String, value: String): Boolean =
        prefs.edit().putString(name, encrypt(value)).commit()

    fun clearSync(name: String): Boolean =
        prefs.edit().remove(name).commit()

    // ---- A5 阶段3：事务归属 pending（jw_tx_pending/sd_tx_pending = txId）----

    /**
     * SharedPreferences 版 TxPersistence：pending 设置、凭证写入、条件清除
     * 全部经进程级 persistLock 串行；凭证条目与 pending 清除同一 editor
     * 单 commit 原子落盘，不存在部分新旧混合后仍被视为有效认证的窗口。
     * 旧版布尔 pending 读作未知归属 ""，任何事务 commit 都被拒（fail-closed），
     * 退出事务准入时会以自己的 txId 覆盖它，清理后恢复正常。
     */
    private inner class PrefsTxPersistence(
        private val pendingKey: String,
        private val legacyKey: String? = null,
        private val writesJwEpoch: Boolean = false,
        private val jwSide: Boolean = true
    ) : TxPersistence {
        private fun markSide(): Boolean =
            if (jwSide) UnconfirmedRecords.markJw() else UnconfirmedRecords.markSd()

        private fun clearSide(): Boolean =
            if (jwSide) UnconfirmedRecords.clearJw() else UnconfirmedRecords.clearSd()

        private val side: String get() = if (jwSide) "jw" else "sd"

        @Volatile private var s2CommitCalled = false

        private fun markMemory(entry: String) {
            if (jwSide) jwSession.markPersistenceUnconfirmed()
            else sdSession.markPersistenceUnconfirmed()
            // S2 rev2 第 5 项：记录侧别、入口、调用后该侧会话标志（只读）。
            S2Diag.safe {
                val flag = if (jwSide) jwSession.persistenceUnconfirmed else sdSession.persistenceUnconfirmed
                val ind = if (jwSide) UnconfirmedRecords.jwUnconfirmed() else UnconfirmedRecords.sdUnconfirmed()
                S2Diag.record(side, entry, "markMemory", "CALLED", "sessionFlagAfter=" + flag + " independentUnconfirmed=" + ind)
            }
        }

        /** S2 rev2 第 6 项：persistLock 取得与释放。语义与 withLock 相同（finally 释放）。 */
        private inline fun <T> s2Locked(entry: String, block: () -> T): T {
            persistLock.lock()
            try {
                S2Diag.record(side, entry, "persistLock", "ACQUIRED")
                return block()
            } finally {
                S2Diag.record(side, entry, "persistLock", "RELEASED")
                persistLock.unlock()
            }
        }

        /** 调用点记录 clearSide 返回值（调用方仍丢弃它）。不改变 clearSide 的返回值。 */
        private fun s2ClearSideObserved(entry: String): Boolean {
            val r = clearSide()
            S2Diag.record(side, entry, "clearSide", if (r) "TRUE" else "FALSE", "clearSideReturn=" + r)
            return r
        }

        private fun s2CommitResult(ok: Boolean) = if (ok) "TRUE" else "FALSE"
        override fun readPendingTxId(): String? = try {
            when {
                prefs.contains(pendingKey) -> prefs.getString(pendingKey, null) ?: ""
                // 旧版布尔 pending 一次性 fail-closed 迁移：未知归属，任何事务不得提交，
                // 退出事务清理时一并移除旧键后恢复正常
                legacyKey != null && prefs.contains(legacyKey) -> ""
                else -> null
            }
        } catch (_: Exception) {
            "" // 不可读：未知归属，fail-closed
        }

        override fun writePending(txId: String): Boolean = s2Locked("writePending") {
            if (!markSide()) {
                markMemory("writePending")
                return false
            }
            markMemory("writePending")
            try {
                val before = S2Diag.allocSeq()
                S2Diag.recordSeq(before, side, "writePending", "commit_before", "START", "txId=" + txId)
                S2VariantHooks.beforeCommit(side, "writePending")
                s2CommitCalled = true
                val r = prefs.edit().putString(pendingKey, txId).commit()
                val after = S2Diag.allocSeq()
                S2Diag.recordSeq(after, side, "writePending", "commit_after", s2CommitResult(r), "beforeSeq=" + before + " afterSeq=" + after + " txId=" + txId)
                r
            } catch (e: Exception) {
                val after = S2Diag.allocSeq()
                S2Diag.record(side, "writePending", "catch", "EXCEPTION", "exception=" + e.javaClass.name + " entryReturn=false commitCalled=" + s2CommitCalled + " afterSeq=" + after + " txId=" + txId)
                false
            } finally {
                s2CommitCalled = false
            }
        }

        override fun commitLogin(txId: String, entries: Map<String, String?>): TxCommitResult =
            s2Locked("commitLogin") {
                if (!txCommitAllowed(readPendingTxId(), txId)) return TxCommitResult.SUPERSEDED
                if (!markSide()) {
                    markMemory("commitLogin")
                    return TxCommitResult.FAILED
                }
                markMemory("commitLogin")
                try {
                    val ed = prefs.edit()
                    for ((k, v) in entries) {
                        if (v == null) ed.remove(k) else ed.putString(k, encrypt(v))
                    }
                    if (writesJwEpoch) {
                        ed.putString(KEY_JW_AUTH_EPOCH, encrypt(UUID.randomUUID().toString()))
                    }
                    ed.remove(pendingKey)
                    if (legacyKey != null) ed.remove(legacyKey)
                    val before = S2Diag.allocSeq()
                    S2Diag.recordSeq(before, side, "commitLogin", "commit_before", "START", "txId=" + txId)
                    S2VariantHooks.beforeCommit(side, "commitLogin")
                    s2CommitCalled = true
                    val committed = ed.commit()
                    val after = S2Diag.allocSeq()
                    S2Diag.recordSeq(after, side, "commitLogin", "commit_after", s2CommitResult(committed), "beforeSeq=" + before + " afterSeq=" + after + " txId=" + txId)
                    if (committed) {
                        if (writesJwEpoch) epochMigrationFailed = false
                        s2ClearSideObserved("commitLogin")
                        TxCommitResult.COMMITTED
                    } else TxCommitResult.FAILED
                } catch (e: Exception) {
                    S2Diag.record(side, "commitLogin", "catch", "EXCEPTION", "exception=" + e.javaClass.name + " entryReturn=FAILED commitCalled=" + s2CommitCalled + " txId=" + txId)
                    TxCommitResult.FAILED // pending 保留，冷启动 fail-closed
                } finally {
                    s2CommitCalled = false
                }
            }

        override fun commitClear(txId: String, keys: List<String>): TxCommitResult =
            s2Locked("commitClear") {
                if (!txCommitAllowed(readPendingTxId(), txId)) return TxCommitResult.SUPERSEDED
                if (!markSide()) {
                    markMemory("commitClear")
                    return TxCommitResult.FAILED
                }
                markMemory("commitClear")
                try {
                    val ed = prefs.edit()
                    keys.forEach { ed.remove(it) }
                    if (writesJwEpoch) {
                        ed.putString(KEY_JW_AUTH_EPOCH, encrypt(UUID.randomUUID().toString()))
                    }
                    ed.remove(pendingKey)
                    if (legacyKey != null) ed.remove(legacyKey)
                    val before = S2Diag.allocSeq()
                    S2Diag.recordSeq(before, side, "commitClear", "commit_before", "START", "txId=" + txId)
                    S2VariantHooks.beforeCommit(side, "commitClear")
                    s2CommitCalled = true
                    val committed = ed.commit()
                    val after = S2Diag.allocSeq()
                    S2Diag.recordSeq(after, side, "commitClear", "commit_after", s2CommitResult(committed), "beforeSeq=" + before + " afterSeq=" + after + " txId=" + txId)
                    if (committed) {
                        if (writesJwEpoch) epochMigrationFailed = false
                        s2ClearSideObserved("commitClear")
                        TxCommitResult.COMMITTED
                    } else TxCommitResult.FAILED
                } catch (e: Exception) {
                    S2Diag.record(side, "commitClear", "catch", "EXCEPTION", "exception=" + e.javaClass.name + " entryReturn=FAILED commitCalled=" + s2CommitCalled + " txId=" + txId)
                    TxCommitResult.FAILED
                } finally {
                    s2CommitCalled = false
                }
            }

        override fun writeAuthIfNoPending(entries: Map<String, String?>): Boolean =
            s2Locked("writeAuthIfNoPending") {
                if (readPendingTxId() != null) return false
                if (!markSide()) {
                    markMemory("writeAuthIfNoPending")
                    return false
                }
                markMemory("writeAuthIfNoPending")
                try {
                    val ed = prefs.edit()
                    for ((k, v) in entries) {
                        if (v == null) ed.remove(k) else ed.putString(k, encrypt(v))
                    }
                    val before = S2Diag.allocSeq()
                    S2Diag.recordSeq(before, side, "writeAuthIfNoPending", "commit_before", "START")
                    S2VariantHooks.beforeCommit(side, "writeAuthIfNoPending")
                    s2CommitCalled = true
                    val committed = ed.commit()
                    val after = S2Diag.allocSeq()
                    S2Diag.recordSeq(after, side, "writeAuthIfNoPending", "commit_after", s2CommitResult(committed), "beforeSeq=" + before + " afterSeq=" + after)
                    if (!committed) return false
                    s2ClearSideObserved("writeAuthIfNoPending")
                } catch (e: Exception) {
                    S2Diag.record(side, "writeAuthIfNoPending", "catch", "EXCEPTION", "exception=" + e.javaClass.name + " entryReturn=false commitCalled=" + s2CommitCalled)
                    false
                } finally {
                    s2CommitCalled = false
                }
            }
    }

    private val jwPersistence = PrefsTxPersistence(
        KEY_JW_TX_PENDING, KEY_JW_LOGOUT_PENDING, writesJwEpoch = true, jwSide = true
    )
    private val sdPersistence = PrefsTxPersistence(KEY_SD_TX_PENDING, jwSide = false)

    /** pending 存在性判断，不依赖解密（fail-closed）。 */
    fun hasPending(): Boolean = try {
        prefs.contains(KEY_JW_TX_PENDING) || prefs.contains(KEY_JW_LOGOUT_PENDING)
    } catch (_: Exception) { true }

    fun hasSdPending(): Boolean =
        try { prefs.contains(KEY_SD_TX_PENDING) } catch (_: Exception) { true }

    fun jwRemember(): Boolean = get("jw_remember")?.let { it == "1" } ?: (get("jiaowu_pass") != null)

    /** 接受教务登录事务（pending 落盘→gen 推进→FIFO 入队，准入串行）。 */
    fun jwAcceptTx(task: (AuthTx) -> Unit): AuthTx = jwSession.accept(jwPersistence, task)

    /** 接受水电登录事务。 */
    fun sdAcceptTx(task: (AuthTx) -> Unit): AuthTx = sdSession.accept(sdPersistence, task)

    /**
     * 条件提交教务登录凭证：pending 不属于本事务返回 SUPERSEDED（不写不删）；
     * 凭证与 pending 清除同一 commit。user 始终写入新账号，避免
     * remember=false 时残留旧账号身份被恢复；pass/cookies 为 null 同步清除。
     */
    fun persistJwLogin(
        tx: AuthTx, user: String, pass: String?, cookies: String?, remember: Boolean
    ): TxCommitResult {
        val r = jwPersistence.commitLogin(
            tx.txId,
            mapOf(
                "jw_remember" to if (remember) "1" else "0",
                "jiaowu_user" to user,
                "jiaowu_pass" to pass,
                "jiaowu_cookies" to cookies
            )
        )
        if (r == TxCommitResult.COMMITTED) jwSession.onTxCommitted(tx)
        else if (r == TxCommitResult.FAILED) jwSession.markPersistenceUnconfirmed()
        return r
    }

    /** 条件提交水电登录凭证（语义同 persistJwLogin）。 */
    fun persistSdLogin(tx: AuthTx, entries: Map<String, String?>): TxCommitResult {
        val r = sdPersistence.commitLogin(tx.txId, entries)
        if (r == TxCommitResult.COMMITTED) sdSession.onTxCommitted(tx)
        else if (r == TxCommitResult.FAILED) sdSession.markPersistenceUnconfirmed()
        return r
    }

    /** 教务退出事务：cleanup 在 FIFO 执行并返回提交结果，终态恰好交付一次。 */
    fun jwLogoutTx(cleanup: (AuthTx) -> TxCommitResult, onResult: (String) -> Unit): AuthTx =
        jwSession.logout(jwPersistence, cleanup, onResult)

    /** 水电退出事务（与教务同一终态模型）。 */
    fun sdLogoutTx(cleanup: (AuthTx) -> TxCommitResult, onResult: (String) -> Unit): AuthTx =
        sdSession.logout(sdPersistence, cleanup, onResult)

    /** 退出清理的磁盘部分：条件清除凭证+本事务 pending，单 commit。 */
    fun clearJwCredentials(tx: AuthTx): TxCommitResult =
        jwPersistence.commitClear(
            tx.txId,
            listOf("jiaowu_user", "jiaowu_pass", "jiaowu_cookies", "jw_remember")
        )

    fun clearSdCredentials(tx: AuthTx): TxCommitResult =
        sdPersistence.commitClear(
            tx.txId,
            listOf("shuidian_user", "shuidian_pass", "shuidian_openid", "shuidian_cookies")
        )

    /** 已授权写回的教务认证键落盘（persistLock + pending 门控，禁止走 put/apply）。 */
    fun putJwAuth(entries: Map<String, String?>): Boolean =
        jwPersistence.writeAuthIfNoPending(entries)

    /** 已授权写回的水电认证键落盘（同上）。 */
    fun putSdAuth(entries: Map<String, String?>): Boolean =
        sdPersistence.writeAuthIfNoPending(entries)

    enum class ReadStatus { FOUND, NOT_FOUND, ERROR }
    data class ReadResult(val status: ReadStatus, val value: String?)
    fun getResult(name: String): ReadResult {
        if (!prefs.contains(name)) return ReadResult(ReadStatus.NOT_FOUND, null)
        val v = get(name)
        return if (v == null) ReadResult(ReadStatus.ERROR, null) else ReadResult(ReadStatus.FOUND, v)
    }

    fun get(name: String): String? {
        val raw = prefs.getString(name, null) ?: return null
        return try {
            val (ivB64, ctB64) = raw.split(":", limit = 2)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE, key(),
                GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP))
            )
            String(cipher.doFinal(Base64.decode(ctB64, Base64.NO_WRAP)), Charsets.UTF_8)
        } catch (e: Exception) {
            null
        }
    }

    fun clear(name: String) {
        val ed = prefs.edit().remove(name)
        s2ApplyObserved("clear", name, ed)
    }

    companion object {
        private const val ALIAS = "xiangyou_store_key"

        /** 教务事务 pending 标记：当前事务 txId（A5 阶段3，Grok 确认方案）。 */
        const val KEY_JW_TX_PENDING = "jw_tx_pending"

        /** 旧版布尔退出标记：仅作一次性 fail-closed 迁移，退出清理时移除。 */
        const val KEY_JW_LOGOUT_PENDING = "jw_logout_pending"

        /** 水电事务 pending 标记（语义同教务）。 */
        const val KEY_SD_TX_PENDING = "sd_tx_pending"

        /** 教务认证持久化代际号（随机 UUID，随教务凭证同一次 commit 更新；不参与 pending 判断）。 */
        const val KEY_JW_AUTH_EPOCH = "jw_auth_epoch"

        /** 迁移失败标记：进程级内存状态，不落盘；仅在教务提交成功写入新代际号后清除。 */
        @Volatile var epochMigrationFailed: Boolean = false

        /** 单一进程级单线程 FIFO：认证与持久化任务顺序域，不随 Activity 销毁关闭。 */
        val io = Executors.newSingleThreadExecutor()

        /** 教务认证互斥（进程级，前台与 KbSync 共用）。 */
        val jwAuthBusy = AtomicBoolean(false)

        /** 持久化协调锁：所有认证凭证写/pending 设置/条件清除串行（guard 内禁止磁盘 I/O，此锁独立）。 */
        private val persistLock = ReentrantLock()

        val jwSession = AuthSession(io)
        val sdSession = AuthSession(io)

        // 恢复、登录放行和对外未确认判断走这里。独立记录在 persistLock 内读取。
        // persistLock 是 ReentrantLock：同一线程已持锁时可以重入。
        // 其他线程若在 clear() 尚未返回时读取，会等到这次 clear() 结束。
        // 生产路径没有门控暂停。隔离测试变体的窗口门控停在 persistLock 内，等待期间这些读取会一直等到门控释放或超时。
        val persistenceUnconfirmed: Boolean
            get() = persistLock.withLock {
                jwSession.persistenceUnconfirmed || UnconfirmedRecords.jwUnconfirmed()
            }
        val sdPersistenceUnconfirmed: Boolean
            get() = persistLock.withLock {
                sdSession.persistenceUnconfirmed || UnconfirmedRecords.sdUnconfirmed()
            }

        fun addObserver(o: (AuthState) -> Unit) = jwSession.addObserver(o)
        fun removeObserver(o: (AuthState) -> Unit) = jwSession.removeObserver(o)

        fun jwState(): AuthState = jwSession.state()
        fun sdState(): AuthState = sdSession.state()

        fun jwInitFromDisk(user: String?) = jwSession.initFromDisk(user)
        fun sdInitFromDisk(user: String?) = sdSession.initFromDisk(user)

        /** 事务绑定回滚（优先）；无参版仅限冷启动等权威初始化路径。两者都通知观察者。 */
        fun jwRollbackOwner(txGen: Long): Boolean = jwSession.rollbackOwner(txGen)
        fun sdRollbackOwner(txGen: Long): Boolean = sdSession.rollbackOwner(txGen)
        fun jwRollbackOwner() = jwSession.rollbackOwner()
        fun sdRollbackOwner() = sdSession.rollbackOwner()

        fun enqueueJwIfCurrent(gen0: Long, owner0: String?, task: () -> Unit): Boolean =
            jwSession.enqueueIfCurrent(gen0, owner0, task)

        fun enqueueSdIfCurrent(gen0: Long, owner0: String?, task: () -> Unit): Boolean =
            sdSession.enqueueIfCurrent(gen0, owner0, task)

        fun jwSetOwner(gen: Long, owner: String): Boolean = jwSession.setOwner(gen, owner)
        fun sdSetOwner(gen: Long, owner: String): Boolean = sdSession.setOwner(gen, owner)

        /** 无条件入队（清理任务等权威顺序任务）。 */
        fun enqueue(task: () -> Unit) { io.execute(task) }
    }
}

/** 一次被接受的认证事务。txId 非敏感（随机 UUID，不含账号/Cookie）。 */
data class AuthTx(val gen: Long, val txId: String, val version: Long)

enum class TxCommitResult { COMMITTED, SUPERSEDED, FAILED }

/** 事务未被接受（pending 落盘失败或队列提交失败）。gen 推进与否见各方法注释。 */
class TxSubmitException(message: String, cause: Throwable? = null) : Exception(message, cause)

/**
 * 事务持久化边界。实现必须保证：
 * - writePending/commitLogin/commitClear 之间有真正的并发协调（同一把持久化锁）；
 * - commitLogin/commitClear 先核 pending 归属，不属于本事务返回 SUPERSEDED，
 *   不得写入、不得清除他人 pending；
 * - 凭证条目与 pending 清除尽可能同一原子提交（SharedPreferences 单 commit）。
 */
interface TxPersistence {
    /** 当前 pending 归属 txId；null=无 pending；""=旧版布尔/不可读 pending（未知归属，fail-closed）。 */
    fun readPendingTxId(): String?

    /** 同步落盘本事务 pending 标记。 */
    fun writePending(txId: String): Boolean

    /** 条件提交登录凭证：entries 值为 null 表示删除该键。 */
    fun commitLogin(txId: String, entries: Map<String, String?>): TxCommitResult

    /** 条件清除凭证键并清除本事务 pending。 */
    fun commitClear(txId: String, keys: List<String>): TxCommitResult

    /**
     * 已授权普通写回的认证键写入（机制 B：入队前 gen+owner 授权，
     * 任务体内不查 gen）。必须与事务提交同一持久化协调：pending 存在
     * （新事务已接受）时不得写认证键，防止旧 Cookie 在新事务 commit
     * 并清 pending 后盖回形成混合凭证。判断依据是 pending 归属，
     * 不是执行时 gen 丢弃。返回是否已落盘。
     */
    fun writeAuthIfNoPending(entries: Map<String, String?>): Boolean
}

/** 冷启动恢复判定（纯函数，MainActivity 与测试共用同一口径）。 */
fun coldRestoreAllowed(
    pendingPresent: Boolean,
    persistenceUnconfirmed: Boolean,
    remember: Boolean,
    user: String?,
    cookies: String?
): Boolean =
    !pendingPresent && !persistenceUnconfirmed && remember &&
        !user.isNullOrBlank() && !cookies.isNullOrBlank()

class AuthSession(private val io: ExecutorService) {

    private val guard = Any()
    private val admissionLock = ReentrantLock()
    private val observers = mutableListOf<(AuthState) -> Unit>()
    private var gen = 0L
    private var owner: String? = null
    private var stateVersion = 0L

    /** 持久化未确认：pending/提交/清理失败或状态无法确认时置位，禁止恢复旧认证。 */
    @Volatile var persistenceUnconfirmed = false
        private set

    fun markPersistenceUnconfirmed() { persistenceUnconfirmed = true }

    fun state(): AuthState = synchronized(guard) { AuthState(gen, owner, stateVersion) }

    fun addObserver(o: (AuthState) -> Unit) = synchronized(guard) { observers.add(o) }
    fun removeObserver(o: (AuthState) -> Unit) = synchronized(guard) { observers.remove(o) }

    /** 调用方须持 guard：快照+入队通知，保证通知顺序与状态变更顺序一致。 */
    private fun notifyObserversLocked() {
        val st = AuthState(gen, owner, stateVersion)
        val copy = observers.toList()
        if (copy.isEmpty()) return
        try {
            io.execute { copy.forEach { try { it(st) } catch (_: Exception) {} } }
        } catch (_: Exception) {
            // 执行器已拒绝：同步交付，避免观察者永远收不到新版本
            copy.forEach { try { it(st) } catch (_: Exception) {} }
        }
    }

    /**
     * 接受一个登录事务。顺序（admissionLock 内串行）：
     * 生成 txId → pending 同步落盘（失败则不接受、gen 不推进、抛 TxSubmitException）
     * → guard 内 gen++/owner=null/通知 → FIFO 入队（提交失败 pending 保留、
     * 置未确认、抛 TxSubmitException，旧事务仍不得复活）。
     * task 在 FIFO 线程执行，拿到不可变 AuthTx。
     */
    fun accept(persistence: TxPersistence, task: (AuthTx) -> Unit): AuthTx =
        admissionLock.withLock {
            val txId = UUID.randomUUID().toString()
            val pendingOk = try { persistence.writePending(txId) } catch (_: Exception) { false }
            if (!pendingOk) {
                persistenceUnconfirmed = true
                throw TxSubmitException("事务标记保存失败，登录未启动")
            }
            synchronized(guard) {
                gen++; owner = null; stateVersion++; notifyObserversLocked()
                val tx = AuthTx(gen, txId, stateVersion)
                try {
                    io.execute { task(tx) }
                } catch (e: Exception) {
                    persistenceUnconfirmed = true
                    throw TxSubmitException("登录任务提交失败", e)
                }
                tx
            }
        }

    /**
     * 接受一个退出事务，终态经 onResult 恰好交付一次：
     * success / superseded / cleanup_failed / submit_failed / failed。
     * pending 落盘失败则事务未被接受：直接终态 failed，不 bump gen、
     * 不跑破坏性清理（规格 2.2/3.4；否则 cleanup 的条件清除必然
     * SUPERSEDED 误报，且凭证残留、跨重启保护未建立）。
     * 队列提交失败 pending 保留、终态 submit_failed。
     * cleanup 绑定本事务 gen 执行：执行时已被新事务取代则跳过清理返回
     * superseded，不碰新事务状态（退出专用规则，普通写回不适用）。
     */
    fun logout(
        persistence: TxPersistence,
        cleanup: (AuthTx) -> TxCommitResult,
        onResult: (String) -> Unit
    ): AuthTx = admissionLock.withLock {
        val txId = UUID.randomUUID().toString()
        val pendingOk = try { persistence.writePending(txId) } catch (_: Exception) { false }
        val done = AtomicBoolean(false)
        fun terminal(result: String) {
            if (done.compareAndSet(false, true)) {
                try { onResult(result) } catch (_: Exception) {}
            }
        }
        if (!pendingOk) {
            persistenceUnconfirmed = true
            terminal("failed")
            val st = state()
            return AuthTx(st.gen, txId, st.version)
        }
        synchronized(guard) {
            gen++; owner = null; stateVersion++; notifyObserversLocked()
            val tx = AuthTx(gen, txId, stateVersion)
            try {
                io.execute {
                    if (state().gen != tx.gen) {
                        terminal("superseded")
                    } else {
                        val r = try { cleanup(tx) } catch (_: Exception) { TxCommitResult.FAILED }
                        when {
                            r == TxCommitResult.SUPERSEDED -> terminal("superseded")
                            r == TxCommitResult.COMMITTED -> {
                                persistenceUnconfirmed = false
                                terminal("success")
                            }
                            else -> {
                                persistenceUnconfirmed = true
                                terminal("cleanup_failed")
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                persistenceUnconfirmed = true
                terminal("submit_failed")
            }
            tx
        }
    }

    /** 绑定事务 gen 设置 owner，过期事务不得设置。 */
    fun setOwner(txGen: Long, newOwner: String): Boolean = synchronized(guard) {
        if (gen != txGen) false
        else { owner = newOwner; stateVersion++; notifyObserversLocked(); true }
    }

    /** 事务提交成功后解除未确认门控（仅当仍是当前事务）。 */
    fun onTxCommitted(tx: AuthTx) {
        if (state().gen == tx.gen) persistenceUnconfirmed = false
    }

    /**
     * 登录 commit 失败回滚：owner 置 null，gen 不回退，通知观察者。
     * 事务绑定版优先；无参版仅限进程初始化等权威路径（冷启动恢复判定）。
     */
    fun rollbackOwner(txGen: Long): Boolean = synchronized(guard) {
        if (gen != txGen) false
        else { owner = null; stateVersion++; notifyObserversLocked(); true }
    }

    fun rollbackOwner() = synchronized(guard) {
        owner = null; stateVersion++; notifyObserversLocked()
    }

    /** 冷启动 guard 初始化：owner 为空时从持久化账号恢复（pending/remember 已由调用方校验）。 */
    fun initFromDisk(user: String?) = synchronized(guard) {
        if (owner == null && !user.isNullOrBlank()) {
            owner = user; stateVersion++; notifyObserversLocked()
        }
    }

    /** 写回授权：gen+owner 双校验与入队原子化；过期拒绝入队。 */
    fun enqueueIfCurrent(gen0: Long, owner0: String?, task: () -> Unit): Boolean =
        synchronized(guard) {
            if (owner0 == null || gen != gen0 || owner != owner0) false
            else {
                try { io.execute(task); true } catch (_: Exception) {
                    persistenceUnconfirmed = true; false
                }
            }
        }

    /** 仅当仍是当前事务时执行内存态动作（guard 内，禁止磁盘/网络 I/O）。 */
    fun runIfCurrent(txGen: Long, block: () -> Unit): Boolean = synchronized(guard) {
        if (gen != txGen) false else { block(); true }
    }

    /** 无条件入队（清理等权威顺序任务）。 */
    fun enqueue(task: () -> Unit) { io.execute(task) }
}

/** 条件提交判定（生产 Prefs 实现与测试 fake 共用同一口径）：pending 必须正是本事务。 */
fun txCommitAllowed(pendingTxId: String?, txId: String): Boolean =
    pendingTxId != null && pendingTxId.isNotEmpty() && pendingTxId == txId
