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
            prefs.edit().remove(name).apply()
            return
        }
        prefs.edit().putString(name, encrypt(value)).apply()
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
        private val legacyKey: String? = null
    ) : TxPersistence {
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

        override fun writePending(txId: String): Boolean = persistLock.withLock {
            try {
                prefs.edit().putString(pendingKey, txId).commit()
            } catch (_: Exception) { false }
        }

        override fun commitLogin(txId: String, entries: Map<String, String?>): TxCommitResult =
            persistLock.withLock {
                if (!txCommitAllowed(readPendingTxId(), txId)) return TxCommitResult.SUPERSEDED
                try {
                    val ed = prefs.edit()
                    for ((k, v) in entries) {
                        if (v == null) ed.remove(k) else ed.putString(k, encrypt(v))
                    }
                    ed.remove(pendingKey)
                    if (legacyKey != null) ed.remove(legacyKey)
                    // 教务登录提交：新代际号与凭证、pending 清除同一 editor、同一次 commit()。
                    // 水电事务不写 jw_auth_epoch。
                    if (pendingKey == KEY_JW_TX_PENDING) {
                        ed.putString(KEY_JW_AUTH_EPOCH, UUID.randomUUID().toString())
                    }
                    if (ed.commit()) {
                        if (pendingKey == KEY_JW_TX_PENDING) clearJwEpochMigrationFailed()
                        TxCommitResult.COMMITTED
                    } else TxCommitResult.FAILED
                } catch (_: Exception) {
                    TxCommitResult.FAILED // pending 保留，冷启动 fail-closed
                }
            }

        override fun commitClear(txId: String, keys: List<String>): TxCommitResult =
            persistLock.withLock {
                if (!txCommitAllowed(readPendingTxId(), txId)) return TxCommitResult.SUPERSEDED
                try {
                    val ed = prefs.edit()
                    keys.forEach { ed.remove(it) }
                    ed.remove(pendingKey)
                    if (legacyKey != null) ed.remove(legacyKey)
                    // 教务退出清理：新代际号与凭证删除、pending 删除同一 editor、同一次 commit()。
                    if (pendingKey == KEY_JW_TX_PENDING) {
                        ed.putString(KEY_JW_AUTH_EPOCH, UUID.randomUUID().toString())
                    }
                    if (ed.commit()) {
                        if (pendingKey == KEY_JW_TX_PENDING) clearJwEpochMigrationFailed()
                        TxCommitResult.COMMITTED
                    } else TxCommitResult.FAILED
                } catch (_: Exception) {
                    TxCommitResult.FAILED
                }
            }

        override fun writeAuthIfNoPending(entries: Map<String, String?>): Boolean =
            persistLock.withLock {
                if (readPendingTxId() != null) return false
                try {
                    val ed = prefs.edit()
                    for ((k, v) in entries) {
                        if (v == null) ed.remove(k) else ed.putString(k, encrypt(v))
                    }
                    ed.commit()
                } catch (_: Exception) {
                    false
                }
            }
    }

    private val jwPersistence = PrefsTxPersistence(KEY_JW_TX_PENDING, KEY_JW_LOGOUT_PENDING)
    private val sdPersistence = PrefsTxPersistence(KEY_SD_TX_PENDING)

    /** pending 存在性判断，不依赖解密（fail-closed）。 */
    fun hasPending(): Boolean = try {
        prefs.contains(KEY_JW_TX_PENDING) || prefs.contains(KEY_JW_LOGOUT_PENDING)
    } catch (_: Exception) { true }

    /**
     * 读取磁盘教务身份与可信代际号。getState 与条件清理共用。
     * 迁移失败标记置位时 epoch 返回 null，即使内存中可能已有该键。
     * 本方法可触发迁移；迁移失败不置 persistenceUnconfirmed、不写 pending、不改凭证。
     */
    fun jwAuthSnapshot(): JwAuthSnapshot = persistLock.withLock { readJwAuthSnapshotLocked(migrate = true) }

    /**
     * 条件退出准入（方案 B）。调用方须已持有 jwAuthBusy。
     * 锁顺序 admissionLock → persistLock。在同一 persistLock 临界区内复核身份与代际号，
     * 匹配后写入退出 pending、推进 gen/owner，并在释放 persistLock 前确认 FIFO 清理任务已入队。
     * 不调用 writePending()，也不走先写 pending 的 jwLogoutTx。
     * 返回非 null 表示同步拒绝或准入失败（未进入异步清理，或 pending 失败/入队失败已终态）；
     * 返回 null 表示已入队，终态经 onResult 恰好一次，调用方须保持 jwAuthBusy 直到该回调。
     */
    fun jwConditionalLogout(
        expectedIdentity: String,
        expectedEpoch: String,
        cleanup: (AuthTx) -> TxCommitResult,
        onResult: (String) -> Unit
    ): String? = CryptoStore.jwSession.withAdmission {
        persistLock.withLock {
            val txId = UUID.randomUUID().toString()
            val reject = checkAndWriteConditionalPendingLocked(expectedIdentity, expectedEpoch, txId)
            if (reject != null) return@withLock reject
            // 仍持有 persistLock：推进 gen/owner 并确认 FIFO 入队，然后才释放 persistLock。
            CryptoStore.jwSession.enqueueLogoutAfterPending(txId, cleanup, onResult)
        }
    }

    /** 调用方须已持有 admissionLock 与 persistLock。匹配时在本临界区内写入退出 pending。 */
    private fun checkAndWriteConditionalPendingLocked(
        expectedIdentity: String,
        expectedEpoch: String,
        txId: String
    ): String? {
        val snap = readJwAuthSnapshotLocked(migrate = true)
        val pendingRead = try {
            PendingRead(false, hasPending())
        } catch (_: Exception) {
            PendingRead(true, true)
        }
        val decision = jwConditionalDecide(
            expectedIdentity = expectedIdentity,
            expectedEpoch = expectedEpoch,
            migrationFailed = CryptoStore.jwEpochMigrationFailed(),
            pendingReadFailed = pendingRead.failed,
            pending = pendingRead.pending,
            persistenceUnconfirmed = CryptoStore.persistenceUnconfirmed,
            identityReadFailed = snap.identityReadFailed,
            identityPresent = snap.identity != null,
            identity = snap.identity,
            epochReadFailed = snap.epochReadFailed,
            epochPresent = snap.epochPresent,
            epoch = snap.epoch,
            epochTrusted = snap.epochTrusted
        )
        if (decision != "match") return decision
        val pendingOk = try {
            prefs.edit().putString(KEY_JW_TX_PENDING, txId).commit()
        } catch (_: Exception) { false }
        if (!pendingOk) {
            CryptoStore.jwSession.markPersistenceUnconfirmed()
            return "failed"
        }
        return null
    }

    private data class PendingRead(val failed: Boolean, val pending: Boolean)

    /** 调用方须已持有 persistLock。 */
    private fun readJwAuthSnapshotLocked(migrate: Boolean): JwAuthSnapshot {
        val identityRead = readJwIdentityLocked()
        if (migrate) migrateJwEpochLocked(identityRead)
        val epochRead = readJwEpochLocked()
        val trusted = !CryptoStore.jwEpochMigrationFailed() &&
            epochRead.status == ReadStatus.FOUND && !epochRead.value.isNullOrEmpty()
        return JwAuthSnapshot(
            identity = if (identityRead.status == ReadStatus.FOUND) identityRead.value else null,
            identityReadFailed = identityRead.status == ReadStatus.ERROR,
            epoch = if (trusted) epochRead.value else null,
            epochPresent = epochRead.status == ReadStatus.FOUND,
            epochReadFailed = epochRead.status == ReadStatus.ERROR,
            epochTrusted = trusted
        )
    }

    private fun readJwIdentityLocked(): ReadResult {
        return try {
            if (!prefs.contains("jiaowu_user")) ReadResult(ReadStatus.NOT_FOUND, null)
            else {
                val v = get("jiaowu_user")
                if (v == null) ReadResult(ReadStatus.ERROR, null) else ReadResult(ReadStatus.FOUND, v)
            }
        } catch (_: Exception) {
            ReadResult(ReadStatus.ERROR, null)
        }
    }

    private fun readJwEpochLocked(): ReadResult {
        return try {
            if (!prefs.contains(KEY_JW_AUTH_EPOCH)) ReadResult(ReadStatus.NOT_FOUND, null)
            else {
                val v = prefs.getString(KEY_JW_AUTH_EPOCH, null)
                if (v.isNullOrEmpty()) ReadResult(ReadStatus.ERROR, null) else ReadResult(ReadStatus.FOUND, v)
            }
        } catch (_: Exception) {
            ReadResult(ReadStatus.ERROR, null)
        }
    }

    /**
     * 升级迁移：旧数据没有代际号且磁盘身份存在时，生成 UUID 并用 commit() 写入。
     * 标记置位期间不依据 contains() 判断是否需要重试，每次重新生成并 commit()。
     * 只有本次 commit() 返回 true 才清除标记。
     */
    private fun migrateJwEpochLocked(identityRead: ReadResult) {
        val marker = CryptoStore.jwEpochMigrationFailed()
        if (!marker) {
            val epochRead = readJwEpochLocked()
            if (epochRead.status == ReadStatus.FOUND) return
            if (epochRead.status == ReadStatus.ERROR) return
            if (identityRead.status != ReadStatus.FOUND) return
        } else {
            // 标记置位：身份仍在或读取失败时都允许重试；身份确认不存在则不必迁移。
            if (identityRead.status == ReadStatus.NOT_FOUND) return
        }
        val uuid = UUID.randomUUID().toString()
        val ok = try {
            prefs.edit().putString(KEY_JW_AUTH_EPOCH, uuid).commit()
        } catch (_: Exception) { false }
        if (ok) CryptoStore.clearJwEpochMigrationFailed()
        else CryptoStore.markJwEpochMigrationFailed()
    }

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

    fun clear(name: String) = put(name, null)

    companion object {
        private const val ALIAS = "xiangyou_store_key"

        /** 教务事务 pending 标记：当前事务 txId（A5 阶段3，Grok 确认方案）。 */
        const val KEY_JW_TX_PENDING = "jw_tx_pending"

        /** 旧版布尔退出标记：仅作一次性 fail-closed 迁移，退出清理时移除。 */
        const val KEY_JW_LOGOUT_PENDING = "jw_logout_pending"

        /** 水电事务 pending 标记（语义同教务）。 */
        const val KEY_SD_TX_PENDING = "sd_tx_pending"

        /**
         * 教务持久化认证代际号：随机 UUID 明文。不是 pending 键，不参与 hasPending()。
         * 只经 commit() 写入，且除升级迁移外只与凭证同一 editor 的同一次 commit() 更新。
         */
        const val KEY_JW_AUTH_EPOCH = "jw_auth_epoch"

        /** 单一进程级单线程 FIFO：认证与持久化任务顺序域，不随 Activity 销毁关闭。 */
        val io = Executors.newSingleThreadExecutor()

        /** 教务认证互斥（进程级，前台与 KbSync 共用）。 */
        val jwAuthBusy = AtomicBoolean(false)

        /** 持久化协调锁：所有认证凭证写/pending 设置/条件清除串行（guard 内禁止磁盘 I/O，此锁独立）。 */
        private val persistLock = ReentrantLock()

        val jwSession = AuthSession(io)
        val sdSession = AuthSession(io)

        val persistenceUnconfirmed: Boolean get() = jwSession.persistenceUnconfirmed
        val sdPersistenceUnconfirmed: Boolean get() = sdSession.persistenceUnconfirmed

        /**
         * 进程内代际号迁移失败标记。不落盘，重启后为 false。
         * 与 persistenceUnconfirmed 独立：迁移失败不置后者、不写 pending、不改凭证。
         * 置位期间即使内存中存在 jw_auth_epoch 也不得当作可信。
         */
        private val jwEpochMigrationFailed = AtomicBoolean(false)

        fun jwEpochMigrationFailed(): Boolean = jwEpochMigrationFailed.get()

        fun clearJwEpochMigrationFailed() { jwEpochMigrationFailed.set(false) }

        fun markJwEpochMigrationFailed() { jwEpochMigrationFailed.set(true) }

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

/** getState / 条件清理使用的磁盘身份与代际号快照。epoch 在不可信时为 null。 */
data class JwAuthSnapshot(
    val identity: String?,
    val identityReadFailed: Boolean,
    val epoch: String?,
    val epochPresent: Boolean,
    val epochReadFailed: Boolean,
    val epochTrusted: Boolean
)

/**
 * 条件清理状态表判定（C1–C9、C12、C13）。纯函数，供生产路径与 JVM 单元测试共用。
 * 不覆盖 C0 busy，也不覆盖匹配后的清理终态 C10/C11。
 * C12 优先于 C2：迁移失败标记置位时返回 state_unknown，即使同时存在 pending 或 persistenceUnconfirmed。
 */
fun jwConditionalDecide(
    expectedIdentity: String?,
    expectedEpoch: String?,
    migrationFailed: Boolean,
    pendingReadFailed: Boolean,
    pending: Boolean,
    persistenceUnconfirmed: Boolean,
    identityReadFailed: Boolean,
    identityPresent: Boolean,
    identity: String?,
    epochReadFailed: Boolean,
    epochPresent: Boolean,
    epoch: String?,
    epochTrusted: Boolean
): String {
    if (expectedIdentity.isNullOrEmpty() || expectedEpoch.isNullOrEmpty()) return "state_unknown"
    if (migrationFailed) return "state_unknown"
    if (pendingReadFailed) return "state_unknown"
    if (pending || persistenceUnconfirmed) return "native_pending"
    if (identityReadFailed) return "state_unknown"
    if (!epochTrusted || epochReadFailed || !epochPresent || epoch.isNullOrEmpty()) return "state_unknown"
    if (!identityPresent || identity == null) return "no_credentials"
    if (identity != expectedIdentity) return "state_changed"
    if (epoch != expectedEpoch) return "state_changed"
    return "match"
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
    /** 条件清理准入：与 accept/logout 同一把 admissionLock，保证 admissionLock → persistLock。 */
    fun <T> withAdmission(block: () -> T): T = admissionLock.withLock(block)

    /**
     * 条件退出在 pending 已于 persistLock 内写成功之后调用。
     * 调用方须已持有 admissionLock，且此时仍持有 persistLock。
     * 推进 gen/owner 后把清理任务放入 FIFO；入队失败则 pending 保留、终态 submit_failed。
     * 返回 null 表示入队成功；返回 submit_failed 表示入队失败，由调用方交付终态。
     */
    fun enqueueLogoutAfterPending(
        txId: String,
        cleanup: (AuthTx) -> TxCommitResult,
        onResult: (String) -> Unit
    ): String? {
        val done = AtomicBoolean(false)
        fun terminal(result: String) {
            if (done.compareAndSet(false, true)) {
                try { onResult(result) } catch (_: Exception) {}
            }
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
                // 入队失败：pending 保留。终态由调用方根据返回值交付，避免与 onResult 重复。
                return "submit_failed"
            }
        }
        return null
    }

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
