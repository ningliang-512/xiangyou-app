package com.ning.xiangyou

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.File
import java.security.KeyStore
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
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

    private val appContext = context.applicationContext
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

    fun put(name: String, value: String?): Boolean {
        if (value == null) {
            val ed = prefs.edit().remove(name)
            return s2ApplyObserved("put", name, ed)
        }
        val ed = prefs.edit().putString(name, encrypt(value))
        return s2ApplyObserved("put", name, ed)
    }

    /**
     * put()/clear() 同步落盘（commit）：业务缓存/设置/非事务凭证都走这里，
     * apply() 异步写盘在大退杀进程时可能整批丢失（2026-12-28 真机：大退后
     * 数据与登录态全没）。写入均为低频操作，同步代价可接受。
     * S2 诊断门控点保留原名（apply_before/after），只记录不改变行为。
     */
    private fun s2ApplyObserved(entry: String, name: String, ed: android.content.SharedPreferences.Editor): Boolean {
        val side = s2SideOfKey(name)
        S2Diag.record(side, entry, "apply_before", "BEFORE_APPLY", "key=" + name)
        S2VariantHooks.gate("apply_before", side, entry)
        val ok = try {
            ed.commit()
        } catch (t: Throwable) {
            S2Diag.record(side, entry, "apply_after", "EXCEPTION", "key=" + name + " exception=" + t.javaClass.name)
            throw t
        }
        S2Diag.record(side, entry, "apply_after", if (ok) "RETURNED" else "COMMIT_FALSE", "key=" + name)
        S2VariantHooks.gate("apply_after", side, entry)
        if (!ok) lastSaveFailure = "$name@${System.currentTimeMillis()}"
        return ok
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
        private val jwSide: Boolean = true,
        // 水电 pending 来源前缀（LOGIN:/LOGOUT:）：落盘值带前缀，冷启动据此
        // 区分登录中断（可恢复已存凭证）与退出中断（不可恢复）；教务不带前缀。
        private val pendingPrefix: String? = null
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

        /** 调用点记录 clearSide 返回值。不改变 clearSide 的返回值。 */
        private fun s2ClearSideObserved(entry: String): Boolean {
            val r = clearSide()
            S2Diag.record(side, entry, "clearSide", if (r) "TRUE" else "FALSE", "clearSideReturn=" + r)
            return r
        }

        /**
         * 提交成功后以独立记录清除结果驱动内存未确认标志：
         * 清除成功才清标志；失败保持标志（getter 本就与文件取或，仍阻断）。
         * 写回路径（writeAuthIfNoPending）没有 onTxCommitted 兜底，
         * 漏清会让本进程标志恒真、大退重开被冷启动门控误拦（2026-12-28 真机）。
         */
        private fun settleMemoryAfterCommit(entry: String): Boolean {
            val cleared = s2ClearSideObserved(entry)
            if (cleared) {
                if (jwSide) jwSession.clearPersistenceUnconfirmed()
                else sdSession.clearPersistenceUnconfirmed()
            } else {
                markMemory(entry)
            }
            return cleared
        }

        private fun s2CommitResult(ok: Boolean) = if (ok) "TRUE" else "FALSE"
        override fun readPendingTxId(): String? = try {
            when {
                prefs.contains(pendingKey) -> stripPendingPrefix(prefs.getString(pendingKey, null) ?: "")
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
                val r = prefs.edit().putString(pendingKey, (pendingPrefix ?: "") + txId).commit()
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
                        settleMemoryAfterCommit("commitLogin")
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
                        settleMemoryAfterCommit("commitClear")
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
                    settleMemoryAfterCommit("writeAuthIfNoPending")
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
    private val sdLoginPersistence = PrefsTxPersistence(
        KEY_SD_TX_PENDING, jwSide = false, pendingPrefix = SD_PENDING_LOGIN_PREFIX
    )
    private val sdLogoutPersistence = PrefsTxPersistence(
        KEY_SD_TX_PENDING, jwSide = false, pendingPrefix = SD_PENDING_LOGOUT_PREFIX
    )

    /**
     * 风险7 S4：教务 pending 来源记录包装器（计划 v2 第 4.1.2 节）。
     * 种类由教务入口固定（登录 LOGIN / 退出 LOGOUT），不靠实例或
     * 调用栈猜测；水电 sdPersistence 不经过本包装器，永不改写
     * jwPendingOrigin。writePending 先取 persistLock（ReentrantLock
     * 可重入，内部委托再次取锁不开新临界区），委托 commit 返回后、
     * 释放外层锁之前记录来源：成功记固定种类并记 txId 供防御复核，
     * 失败/异常记 UNKNOWN（磁盘是否已写入不能由返回值排除）。
     * 其余方法原样委托，不改 TxPersistence 签名与 A5 语义。
     */
    private inner class JwOriginRecordingPersistence(
        private val origin: JwPendingOrigin
    ) : TxPersistence {
        override fun readPendingTxId(): String? = jwPersistence.readPendingTxId()

        override fun writePending(txId: String): Boolean = persistLock.withLock {
            val ok = try {
                jwPersistence.writePending(txId)
            } catch (_: Exception) {
                false
            }
            if (ok) {
                jwPendingOrigin = origin
                jwPendingOriginTxId = txId
            } else {
                jwPendingOrigin = JwPendingOrigin.UNKNOWN
                jwPendingOriginTxId = null
            }
            ok
        }

        override fun commitLogin(txId: String, entries: Map<String, String?>): TxCommitResult =
            jwPersistence.commitLogin(txId, entries)

        override fun commitClear(txId: String, keys: List<String>): TxCommitResult =
            jwPersistence.commitClear(txId, keys)

        override fun writeAuthIfNoPending(entries: Map<String, String?>): Boolean =
            jwPersistence.writeAuthIfNoPending(entries)
    }

    private val jwLoginPersistence = JwOriginRecordingPersistence(JwPendingOrigin.LOGIN)
    private val jwLogoutPersistence = JwOriginRecordingPersistence(JwPendingOrigin.LOGOUT)

    /** pending 存在性判断，不依赖解密（fail-closed）。 */
    fun hasPending(): Boolean = try {
        prefs.contains(KEY_JW_TX_PENDING) || prefs.contains(KEY_JW_LOGOUT_PENDING)
    } catch (_: Exception) { true }

    fun hasSdPending(): Boolean =
        try { prefs.contains(KEY_SD_TX_PENDING) } catch (_: Exception) { true }

    /** 水电 pending 来源：none/login/logout/unknown（旧格式无前缀或不可读）。 */
    fun sdPendingOrigin(): String = try {
        if (!prefs.contains(KEY_SD_TX_PENDING)) "none"
        else pendingOriginOf(prefs.getString(KEY_SD_TX_PENDING, null))
    } catch (_: Exception) {
        "unknown"
    }

    /** 本机是否存有可用于一键恢复的水电账号+密码（解密可读）。 */
    fun sdHasStoredCredentials(): Boolean {
        val u = getResult("shuidian_user")
        val p = getResult("shuidian_pass")
        return u.status == ReadStatus.FOUND && !u.value.isNullOrBlank() &&
            p.status == ReadStatus.FOUND && !p.value.isNullOrBlank()
    }

    /**
     * 水电冷启动/展示阻断原因（none=不阻断）：
     * pending_logout/pending_unknown=退出或未知事务中断，不可恢复旧会话；
     * pending_login=登录中断，已存凭证完整时可恢复（前端据此放行）；
     * unconfirmed=独立未确认记录残留；decrypt_error=已存凭证解密失败。
     * 无凭证且无 pending/未确认是正常未登录，返回 none。
     */
    fun sdBlockedReason(): String {
        val user = getResult("shuidian_user")
        val pass = getResult("shuidian_pass")
        val openid = getResult("shuidian_openid")
        if (user.status == ReadStatus.ERROR || pass.status == ReadStatus.ERROR ||
            openid.status == ReadStatus.ERROR
        ) return "decrypt_error"
        return when (sdPendingOrigin()) {
            "logout" -> "pending_logout"
            "unknown" -> "pending_unknown"
            "login" -> "pending_login"
            else -> if (sdPersistenceUnconfirmed) "unconfirmed" else "none"
        }
    }

    // ---- 临时诊断读出（2026-12-28 水电大退丢失取证，正式发版前评估去留）----
    // 只报键存在性/解密成败/文件状态，绝不返回任何凭证值。

    fun diagKeyStatus(name: String): String = try {
        if (!prefs.contains(name)) "不存在"
        else {
            val rawLen = prefs.getString(name, null)?.length ?: -1
            when (getResult(name).status) {
                ReadStatus.FOUND -> "存在·解密成功（密文${rawLen}字）"
                ReadStatus.ERROR -> "存在·解密失败（密文${rawLen}字）"
                ReadStatus.NOT_FOUND -> "不存在"
            }
        }
    } catch (e: Exception) {
        "读取异常 ${e.javaClass.simpleName}"
    }

    fun diagPrefsFile(): String {
        fun fmt(f: File): String = if (!f.exists()) "不存在"
        else "${f.length()}B，mtime " +
            SimpleDateFormat("MM-dd HH:mm:ss", Locale.CHINA).format(Date(f.lastModified()))
        return try {
            val dir = File(appContext.applicationInfo.dataDir, "shared_prefs")
            "secure_store.xml ${fmt(File(dir, "secure_store.xml"))}\n" +
                "secure_store.xml.bak ${fmt(File(dir, "secure_store.xml.bak"))}"
        } catch (e: Exception) {
            "读取异常 ${e.javaClass.simpleName}"
        }
    }

    fun diagKeystore(): String = try {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (!ks.containsAlias(ALIAS)) "别名不存在"
        else {
            val created = ks.getCreationDate(ALIAS)
            if (created == null) "存在，创建时间取不到"
            else "存在，创建于 " +
                SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(created)
        }
    } catch (e: Exception) {
        "读取异常 ${e.javaClass.simpleName}"
    }

    fun diagUnconfirmedFiles(): String = UnconfirmedRecords.fileStates(UnconfirmedRecords.SD_NAME)

    fun jwRemember(): Boolean = get("jw_remember")?.let { it == "1" } ?: (get("jiaowu_pass") != null)

    /**
     * 风险7 S5：一致性快照（rev8 4.4）。在 persistLock 内同一次
     * 组装磁盘身份、代际号、pending P、未确认 U 与迁移状态，
     * 供 Bridge.getState 返回权威字段；分支判定、确认展示与
     * expectedIdentity/expectedEpoch 必须同源于这一次快照，
     * 不得与 jwUser（内存展示身份）或另一次读取拼接。
     * 不要求 jwAuthBusy：登录进行中读到的是提交前或提交后的
     * 完整状态；快照后状态仍可变化，安全性由条件/恢复准入在
     * 互斥内复核保证。持锁教务读取中顺带判定 LEGACY 来源
     * （计划 v2 第 4.1.3 节，与恢复准入同一口径）。
     * 尾巴1 升级迁移：同一次持锁读取中，旧数据（代际号缺失/
     * 旧格式不可读/为空，或上次迁移失败 M=true）在此补写新
     * 代际号并单 commit 落盘，成功后本次快照即返回
     * epoch_present；失败置 epochMigrationFailed（C13），快照
     * epoch=null、migrationState="migration_failed" fail-closed，
     * 下次快照重试。身份不可读时不迁移（快照整体 unavailable）。
     * pending/U 不阻止迁移：迁移只写代际号一键，不动凭证/
     * pending/独立记录，清理授权仍由 P/U 与双匹配门控。
     * 读取异常时快照整体不可用（available=false），P/U 保留
     * 同次原值不强置（见 assembleJwAuthSnapshot 说明）。
     */
    fun jwAuthSnapshot(): JwAuthSnapshot = persistLock.withLock {
        var readError = false
        var pendingPresent = true
        try {
            val hasTx = prefs.contains(KEY_JW_TX_PENDING)
            val hasLegacy = prefs.contains(KEY_JW_LOGOUT_PENDING)
            pendingPresent = hasTx || hasLegacy
            val judged = jwLegacyOrigin(jwPendingOrigin, hasTx, hasLegacy)
            if (judged != jwPendingOrigin) {
                jwPendingOrigin = judged
                jwPendingOriginTxId = null
            }
        } catch (_: Exception) {
            // pending 键读取异常：按 hasPending 既有 fail-closed 口径
            // P=true，来源记 UNKNOWN，快照整体不可用。
            readError = true
            pendingPresent = true
            jwPendingOrigin = JwPendingOrigin.UNKNOWN
            jwPendingOriginTxId = null
        }
        var unconfirmed = true
        try {
            // 含 S2 独立记录；getter 自身取 persistLock，可重入。
            unconfirmed = persistenceUnconfirmed
        } catch (_: Exception) {
            readError = true
            unconfirmed = true
        }
        val identity = try {
            getResult("jiaowu_user")
        } catch (_: Exception) {
            ReadResult(ReadStatus.ERROR, null)
        }
        val epoch = try {
            getResult(KEY_JW_AUTH_EPOCH)
        } catch (_: Exception) {
            ReadResult(ReadStatus.ERROR, null)
        }
        // 先迁移、后读 M：组装参数按序求值，若把迁移调用写进
        // epoch 参数，migrationFailed 会读到迁移前的旧值，迁移
        // 刚失败置位的 M 在本次快照里不可见（f05 实测抓到）。
        val epochAfterMigration = migrateJwEpochIfNeededLocked(identity, epoch)
        assembleJwAuthSnapshot(
            migrationFailed = epochMigrationFailed,
            pendingPresent = pendingPresent,
            persistenceUnconfirmed = unconfirmed,
            identity = identity,
            epoch = epochAfterMigration,
            readError = readError
        )
    }

    /**
     * 尾巴1：升级迁移的写入半边。调用方须持 persistLock（快照
     * 同次读取内），判定见 jwEpochMigrationAction。只写
     * jw_auth_epoch 一键、单 commit：不动凭证/pending/独立
     * 未确认记录，故不标记 U——进程在 commit 中被杀时，代际号
     * 或已落盘（下次读到 epoch_present）或未落盘（下次快照
     * 重试），两种结果都不改变凭证与清理授权。commit 返回
     * false 时内存值已更新但磁盘未落盘，必须置 M 隐藏该值
     * （快照 epoch=null），不得当作已迁移。成功清 M 并返回
     * 新代际号供本次快照组装；失败置 M 并返回迁移前读数，
     * 由组装层按 M fail-closed。
     */
    private fun migrateJwEpochIfNeededLocked(
        identity: ReadResult,
        epoch: ReadResult
    ): ReadResult {
        if (jwEpochMigrationAction(epochMigrationFailed, identity, epoch) !=
            JwEpochMigrationAction.MIGRATE
        ) {
            return epoch
        }
        val newEpoch = UUID.randomUUID().toString()
        return try {
            val encrypted = encrypt(newEpoch)
            S2VariantHooks.beforeCommit("jw", "epochMigration")
            val committed = prefs.edit()
                .putString(KEY_JW_AUTH_EPOCH, encrypted)
                .commit()
            S2Diag.safe {
                S2Diag.record(
                    "jw", "epochMigration", "commit_after",
                    if (committed) "TRUE" else "FALSE"
                )
            }
            if (committed) {
                epochMigrationFailed = false
                ReadResult(ReadStatus.FOUND, newEpoch)
            } else {
                epochMigrationFailed = true
                epoch
            }
        } catch (e: Exception) {
            S2Diag.safe {
                S2Diag.record(
                    "jw", "epochMigration", "catch", "EXCEPTION",
                    "exception=" + e.javaClass.name
                )
            }
            epochMigrationFailed = true
            epoch
        }
    }

    /** 接受教务登录事务（pending 落盘→gen 推进→FIFO 入队，准入串行）。来源记 LOGIN。 */
    fun jwAcceptTx(task: (AuthTx) -> Unit): AuthTx = jwSession.accept(jwLoginPersistence, task)

    /** 接受水电登录事务（pending 带 LOGIN 来源前缀）。 */
    fun sdAcceptTx(task: (AuthTx) -> Unit): AuthTx = sdSession.accept(sdLoginPersistence, task)

    /**
     * 条件提交教务登录凭证：pending 不属于本事务返回 SUPERSEDED（不写不删）；
     * 凭证与 pending 清除同一 commit。user 始终写入新账号，避免
     * remember=false 时残留旧账号身份被恢复；pass/cookies 为 null 同步清除。
     */
    fun persistJwLogin(
        tx: AuthTx, user: String, pass: String?, cookies: String?, remember: Boolean
    ): TxCommitResult {
        // 来源转换与提交同临界区：外层重入 persistLock，commit 返回后、
        // 释放外层锁之前更新，避免 pending 已删而来源仍为 LOGIN 被读到。
        val r = persistLock.withLock {
            val result = jwPersistence.commitLogin(
            tx.txId,
            mapOf(
                "jw_remember" to if (remember) "1" else "0",
                "jiaowu_user" to user,
                "jiaowu_pass" to pass,
                "jiaowu_cookies" to cookies
            )
            )
            recordJwOriginAfterCommit(result, tx.txId)
            result
        }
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

    /** 教务退出事务：cleanup 在 FIFO 执行并返回提交结果，终态恰好交付一次。来源记 LOGOUT。 */
    fun jwLogoutTx(cleanup: (AuthTx) -> TxCommitResult, onResult: (String) -> Unit): AuthTx =
        jwSession.logout(jwLogoutPersistence, cleanup, onResult)

    /** 水电退出事务（与教务同一终态模型；pending 带 LOGOUT 来源前缀）。 */
    fun sdLogoutTx(cleanup: (AuthTx) -> TxCommitResult, onResult: (String) -> Unit): AuthTx =
        sdSession.logout(sdLogoutPersistence, cleanup, onResult)

    /**
     * 风险7 S3：条件退出准入（rev8 5.2 方案B / 5.4 C 表）。本步只准备
     * CryptoStore 内准入，不接 Bridge、不改正常退出 jwLogout。
     * 顺序：参数检查（C1，不取互斥）→ tryBeginJwAuth（C0 busy）→
     * admissionLock → persistLock 内读 M/P/U/I/E 并按 C 表判定 →
     * 仅匹配（C9）在同一 persistLock 临界区内 writePending 写退出
     * pending、推进 gen、FIFO 入队并确认入队，之后才释放锁。
     * 拒绝不写 pending、不推进 gen、不入队、不删凭证，也不降级为
     * 无条件退出。终态经 onResult 恰好交付一次：拒绝类
     * （state_unknown/busy/native_pending/no_credentials/state_changed/
     * failed/submit_failed）在准入返回前同步交付；cleared/
     * cleanup_failed/superseded 等 FIFO 清理终态异步交付，入队成功
     * 不得提前回报 cleared。jwAuthBusy 由 finish 恰好释放一次：
     * 拒绝路径在结果交付后释放，匹配路径保持到 FIFO 终态。
     * cleanup 缺省为 clearJwCredentials；未来 Bridge 接线时可传入
     * 沿用 jwLogout 的内存会话/Cookie 清理（best-effort），不得另起
     * 一套清理。代际号缺失/不可读按 C5 拒绝；准入本身不补迁移（迁移在快照读取时完成，尾巴1），M=true 按 C12 拒绝。
     */
    fun jwConditionalLogout(
        expectedIdentity: String?,
        expectedEpoch: String?,
        cleanup: ((AuthTx) -> TxCommitResult)? = null,
        onResult: (String) -> Unit
    ) {
        // C1：期望身份/代际号为空则状态不可信，不获取互斥、不读不改存储。
        if (expectedIdentity.isNullOrEmpty() || expectedEpoch.isNullOrEmpty()) {
            onResult("state_unknown")
            return
        }
        // C0：认证互斥被占用直接 busy，不清理。
        if (!tryBeginJwAuth()) {
            onResult("busy")
            return
        }
        val cleanupFn: (AuthTx) -> TxCommitResult = cleanup ?: { tx -> clearJwCredentials(tx) }
        val finished = AtomicBoolean(false)
        fun finish(result: String) {
            if (finished.compareAndSet(false, true)) {
                try {
                    onResult(result)
                } finally {
                    endJwAuth()
                }
            }
        }
        try {
            jwSession.conditionalLogout(
                // 匹配后写退出 pending 经退出来源包装器，来源记 LOGOUT。
                persistence = jwLogoutPersistence,
                persistLock = persistLock,
                decide = {
                    // 已在 admissionLock→persistLock 内。U 用含独立记录的
                    // persistenceUnconfirmed（其自身取 persistLock，可重入）；
                    // P 的 hasPending 读取异常返回 true，按 pending 存在处理。
                    jwConditionalLogoutDecision(
                        migrationFailed = epochMigrationFailed,
                        pendingPresent = hasPending(),
                        persistenceUnconfirmed = persistenceUnconfirmed,
                        identity = getResult("jiaowu_user"),
                        epoch = getResult(KEY_JW_AUTH_EPOCH),
                        expectedIdentity = expectedIdentity,
                        expectedEpoch = expectedEpoch
                    )
                },
                cleanup = cleanupFn,
                onResult = { result -> finish(result) }
            )
        } catch (e: Exception) {
            // 准入编排的意外异常：pending 可能已写（fail-closed 冷启动保护），
            // 不伪报 cleared；终态 failed 并释放互斥。
            finish("failed")
        }
    }

    /**
     * 风险7 S4：恢复条件清理准入（rev8 5.7，R 表；计划 v2 第 4.1 节）。
     * 分支 1A 专用：期望值来自触发本次 1A 分类的那次一致性快照，
     * 调用前不得刷新（JS 侧 S6 约束，本步不接 Bridge/index.html）。
     * expectedNoCredentials=true 表示快照无凭证，此时 expectedIdentity
     * 必须为空、expectedEpoch 仍须为快照代际号。顺序：R1 参数检查
     * （不取互斥）→ R0 tryBeginJwAuth（busy）→ admissionLock →
     * persistLock 内判定 LEGACY、读 M/P/U/I/E/来源并按 R 表复核 →
     * 仅匹配（R10/R12）在同一临界区内经退出来源包装器写退出
     * pending（覆盖遗留 pending，来源记 LOGOUT）、推进 gen、FIFO
     * 入队确认后释放锁。拒绝不写 pending、不推进 gen、不删凭证，
     * 不降级为无条件 jwLogout。终态恰好交付一次：拒绝类同步交付，
     * cleared/cleanup_failed/superseded 等 FIFO 终态（R13/R14）。
     * U 用含 S2 独立记录的 persistenceUnconfirmed：同进程 U=true
     * 一律 R4 拒绝。E 缺失按 R8/R11 拒绝；准入本身不补迁移
     * （迁移在触发分类的那次快照读取时完成，尾巴1），M=true
     * 按 R2 拒绝。
     */
    fun jwRecoveryConditionalLogout(
        expectedIdentity: String?,
        expectedEpoch: String?,
        expectedNoCredentials: Boolean,
        cleanup: ((AuthTx) -> TxCommitResult)? = null,
        onResult: (String) -> Unit
    ) {
        // R1：参数组合非法则状态不可信，不获取互斥、不读不改存储。
        val paramsValid = !expectedEpoch.isNullOrEmpty() &&
            if (expectedNoCredentials) expectedIdentity.isNullOrEmpty()
            else !expectedIdentity.isNullOrEmpty()
        if (!paramsValid) {
            onResult("state_unknown")
            return
        }
        // R0：认证互斥被占用直接 busy，遗留 pending 不被改写。
        if (!tryBeginJwAuth()) {
            onResult("busy")
            return
        }
        val cleanupFn: (AuthTx) -> TxCommitResult = cleanup ?: { tx -> clearJwCredentials(tx) }
        val finished = AtomicBoolean(false)
        fun finish(result: String) {
            if (finished.compareAndSet(false, true)) {
                try {
                    onResult(result)
                } finally {
                    endJwAuth()
                }
            }
        }
        try {
            jwSession.conditionalLogout(
                persistence = jwLogoutPersistence,
                persistLock = persistLock,
                decide = {
                    // 已在 admissionLock→persistLock 内。LEGACY 只在此类
                    // 持锁教务读取中判定（计划 4.1.3）；读取异常记 UNKNOWN。
                    val origin = try {
                        val hasTx = prefs.contains(KEY_JW_TX_PENDING)
                        val hasLegacy = prefs.contains(KEY_JW_LOGOUT_PENDING)
                        val judged = jwLegacyOrigin(jwPendingOrigin, hasTx, hasLegacy)
                        if (judged != jwPendingOrigin) {
                            jwPendingOrigin = judged
                            jwPendingOriginTxId = null
                        }
                        judged
                    } catch (_: Exception) {
                        jwPendingOrigin = JwPendingOrigin.UNKNOWN
                        jwPendingOriginTxId = null
                        JwPendingOrigin.UNKNOWN
                    }
                    // 防御性 txId 复核：记录的来源事务与当前 pending
                    // 归属不一致说明记录不可信（R9）。
                    val currentTxId = jwPersistence.readPendingTxId()
                    val txMismatch = when (origin) {
                        JwPendingOrigin.LOGIN, JwPendingOrigin.LOGOUT ->
                            jwPendingOriginTxId == null || jwPendingOriginTxId != currentTxId
                        JwPendingOrigin.LEGACY -> currentTxId != ""
                        JwPendingOrigin.NONE, JwPendingOrigin.UNKNOWN -> false
                    }
                    jwRecoveryCleanupDecision(
                        migrationFailed = epochMigrationFailed,
                        pendingPresent = hasPending(),
                        persistenceUnconfirmed = persistenceUnconfirmed,
                        identity = getResult("jiaowu_user"),
                        epoch = getResult(KEY_JW_AUTH_EPOCH),
                        expectedIdentity = expectedIdentity,
                        expectedEpoch = expectedEpoch!!,
                        expectedNoCredentials = expectedNoCredentials,
                        origin = origin,
                        originTxMismatch = txMismatch
                    )
                },
                cleanup = cleanupFn,
                onResult = { result -> finish(result) }
            )
        } catch (e: Exception) {
            finish("failed")
        }
    }

    /** 退出清理的磁盘部分：条件清除凭证+本事务 pending，单 commit。来源按结果转换。 */
    fun clearJwCredentials(tx: AuthTx): TxCommitResult = persistLock.withLock {
        val r = jwPersistence.commitClear(
            tx.txId,
            listOf("jiaowu_user", "jiaowu_pass", "jiaowu_cookies", "jw_remember")
        )
        recordJwOriginAfterCommit(r, tx.txId)
        r
    }

    /** 调用方须持 persistLock。COMMITTED→NONE，FAILED→UNKNOWN，SUPERSEDED 保持。 */
    private fun recordJwOriginAfterCommit(result: TxCommitResult, txId: String) {
        val next = jwOriginAfterCommit(result, jwPendingOrigin)
        if (next != jwPendingOrigin) {
            jwPendingOrigin = next
            if (next == JwPendingOrigin.NONE || next == JwPendingOrigin.UNKNOWN) {
                jwPendingOriginTxId = null
            }
        }
    }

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

    fun clear(name: String): Boolean {
        val ed = prefs.edit().remove(name)
        return s2ApplyObserved("clear", name, ed)
    }

    companion object {
        @Volatile var lastSaveFailure: String? = null
        private const val ALIAS = "xiangyou_store_key"

        /** 教务事务 pending 标记：当前事务 txId（A5 阶段3，Grok 确认方案）。 */
        const val KEY_JW_TX_PENDING = "jw_tx_pending"

        /** 旧版布尔退出标记：仅作一次性 fail-closed 迁移，退出清理时移除。 */
        const val KEY_JW_LOGOUT_PENDING = "jw_logout_pending"

        /** 水电事务 pending 标记（语义同教务）。 */
        const val KEY_SD_TX_PENDING = "sd_tx_pending"

        /** 教务认证持久化代际号（随机 UUID，随教务凭证同一次 commit 更新；不参与 pending 判断）。 */
        const val KEY_JW_AUTH_EPOCH = "jw_auth_epoch"

        /** 迁移失败标记：进程级内存状态，不落盘；快照迁移 commit 失败时置位（C13），迁移重试成功或教务提交成功写入新代际号后清除。 */
        @Volatile var epochMigrationFailed: Boolean = false

        /**
         * 教务 pending 来源记录：进程级内存状态，不落盘、不新增持久化
         * 来源字段。启动初值 UNKNOWN，不扫描磁盘；只由教务入口更新
         * （登录/退出包装器、条件与恢复条件准入、教务提交结果转换、
         * 持锁读取中的 LEGACY 判定），水电路径永不改写。
         */
        @Volatile var jwPendingOrigin: JwPendingOrigin = JwPendingOrigin.UNKNOWN

        /** 来源记录对应的 pending txId（LOGIN/LOGOUT 时有效，供 R9 防御复核）。 */
        @Volatile var jwPendingOriginTxId: String? = null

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
    @Volatile private var diskInitialized = false
    private var stateVersion = 0L

    /** 持久化未确认：pending/提交/清理失败或状态无法确认时置位，禁止恢复旧认证。 */
    @Volatile var persistenceUnconfirmed = false
        private set

    fun markPersistenceUnconfirmed() { persistenceUnconfirmed = true }

    /** 持久化已确认（commit 成功且独立记录清除成功）后解除未确认门控。 */
    fun clearPersistenceUnconfirmed() { persistenceUnconfirmed = false }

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
                gen++; owner = null; diskInitialized = true; stateVersion++; notifyObserversLocked()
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
            gen++; owner = null; diskInitialized = true; stateVersion++; notifyObserversLocked()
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

    /**
     * 风险7 S3 条件退出准入编排（AuthSession 内新增，不改 accept/logout
     * 既有路径）。锁顺序固定 admissionLock → persistLock → guard：
     * decide 在 admissionLock+persistLock 内复核（返回 null=匹配，
     * 非 null=拒绝终态码，此时不写 pending、不推进 gen、不入队）；
     * 匹配后仍在同一 persistLock 临界区内 writePending（复用教务
     * writePending，保留 S2 先标记独立未确认记录的顺序），成功后在
     * guard 内推进 gen/owner=null 并 FIFO 入队，入队确认后才释放
     * persistLock 与 admissionLock。pending 写入失败终态 failed
     * （不推进 gen）；入队失败 pending 保留、置未确认、终态
     * submit_failed。FIFO 任务执行时 gen 已被取代则 superseded 不删除；
     * cleanup COMMITTED 为 cleared，SUPERSEDED 为 superseded，
     * 其他为 cleanup_failed 并保持未确认。终态恰好交付一次；拒绝与
     * failed/submit_failed 在释放两把锁后交付。
     * notifyObserversLocked 的同步回退（执行器已拒绝时）在 guard 内
     * 同步调用观察者：此时同线程持 admissionLock+persistLock，两者
     * 均为 ReentrantLock 可重入，不死锁；与 logout 既有通知位置一致，
     * 仅多持 persistLock。guard 内既有路径不获取 persistLock，
     * 故 persistLock → guard 无反向获取。
     */
    fun conditionalLogout(
        persistence: TxPersistence,
        persistLock: ReentrantLock,
        decide: () -> String?,
        cleanup: (AuthTx) -> TxCommitResult,
        onResult: (String) -> Unit
    ) {
        admissionLock.withLock {
            val txId = UUID.randomUUID().toString()
            val done = AtomicBoolean(false)
            fun terminal(result: String) {
                if (done.compareAndSet(false, true)) {
                    try { onResult(result) } catch (_: Exception) {}
                }
            }
            var immediate: String? = null
            persistLock.withLock {
                val rejection = try {
                    decide()
                } catch (_: Exception) {
                    // 复核读取异常：状态不可信，fail-closed，不写 pending。
                    "state_unknown"
                }
                if (rejection != null) {
                    immediate = rejection
                } else {
                    val pendingOk = try { persistence.writePending(txId) } catch (_: Exception) { false }
                    if (!pendingOk) {
                        persistenceUnconfirmed = true
                        immediate = "failed"
                    } else {
                        synchronized(guard) {
                            gen++; owner = null; diskInitialized = true; stateVersion++; notifyObserversLocked()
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
                                                terminal("cleared")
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
                                immediate = "submit_failed"
                            }
                        }
                    }
                }
            }
            immediate?.let { terminal(it) }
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
        // 只允许进程内首次冷启动恢复；退出后后台同步不得把 owner 复活（0.21.7）
        if (diskInitialized) return@synchronized
        diskInitialized = true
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

/** 水电 pending 落盘值来源前缀；无前缀（旧格式）视为未知来源。 */
const val SD_PENDING_LOGIN_PREFIX = "LOGIN:"
const val SD_PENDING_LOGOUT_PREFIX = "LOGOUT:"

/** 剥离 pending 来源前缀，得到 txId 本体（旧格式原样返回）。 */
fun stripPendingPrefix(raw: String): String = when {
    raw.startsWith(SD_PENDING_LOGIN_PREFIX) -> raw.removePrefix(SD_PENDING_LOGIN_PREFIX)
    raw.startsWith(SD_PENDING_LOGOUT_PREFIX) -> raw.removePrefix(SD_PENDING_LOGOUT_PREFIX)
    else -> raw
}

/** pending 落盘值来源：login/logout/unknown（无前缀旧格式或不可读）。 */
fun pendingOriginOf(raw: String?): String = when {
    raw == null -> "none"
    raw.startsWith(SD_PENDING_LOGIN_PREFIX) -> "login"
    raw.startsWith(SD_PENDING_LOGOUT_PREFIX) -> "logout"
    else -> "unknown"
}
