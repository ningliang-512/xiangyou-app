package com.ning.xiangyou

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 凭证只存本机：AES-256-GCM，密钥在 Android Keystore 里不出设备。
 * SharedPreferences 里只有密文 + IV。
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

    /**
     * 教务登录成功后的持久化顺序（原生/网页登录共用）：
     * 先同步建立 pending 标记（正常登录/换号时原本可能没有标记，
     * 不先建立则凭证 commit 之间被杀会留下新旧混合凭证且重启无从识别），
     * 标记落盘失败立即终止、不修改任何凭证；再同步落盘新账号凭证
     * （pass/cookies 为 null 表示同步清除旧残留），全部成功后最后清除标记。
     * 任一步失败或进程中断，标记保持存在，重启后不得恢复混合/旧账号；
     * 网络认证成功本身不解除持久化门控。
     * user 始终写入新账号，避免 remember=false 时残留旧账号身份被恢复。
     */
    /** pending 明文布尔标记：contains 存在性判断，不依赖解密（fail-closed）。 */
    fun hasPending(): Boolean = try { prefs.contains(KEY_JW_LOGOUT_PENDING) } catch (_: Exception) { true }
    fun putPendingSync(): Boolean = try {
        prefs.edit().putBoolean(KEY_JW_LOGOUT_PENDING, true).commit()
    } catch (_: Exception) { false }
    fun clearPendingSync(): Boolean = clearSync(KEY_JW_LOGOUT_PENDING)
    fun jwRemember(): Boolean = get("jw_remember")?.let { it == "1" } ?: (get("jiaowu_pass") != null)

    fun persistJwLogin(user: String, pass: String?, cookies: String?, remember: Boolean = true): Boolean {
        return try {
            if (!putPendingSync()) {
                // 预写失败禁止继续提交：清旧凭证防冷启动复活（v4/v8 裁决）
                listOf("jiaowu_user", "jiaowu_pass", "jiaowu_cookies", "jw_remember")
                    .forEach { try { clearSync(it) } catch (_: Exception) {} }
                persistenceUnconfirmed = true
                return false
            }
            val results = listOf(
                putSync("jw_remember", if (remember) "1" else "0"),
                putSync("jiaowu_user", user),
                if (pass != null) putSync("jiaowu_pass", pass) else clearSync("jiaowu_pass"),
                if (cookies != null) putSync("jiaowu_cookies", cookies) else clearSync("jiaowu_cookies")
            )
            val ok = results.all { it } && clearPendingSync()
            persistenceUnconfirmed = !ok
            ok
        } catch (_: Exception) {
            persistenceUnconfirmed = true
            false
        }
    }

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

        /** 退出意图标记：退出开始时同步写入，凭证全部清完或新登录成功后才清除。 */
        const val KEY_JW_LOGOUT_PENDING = "jw_logout_pending"

        // ---- A5 阶段1 地基：进程级 guard/gen/owner/FIFO（单进程，Manifest 无 android:process）----
        /** 单一进程级单线程 FIFO：认证与持久化任务顺序域，不随 Activity 销毁关闭。 */
        val io = Executors.newSingleThreadExecutor()

        /** 教务认证互斥（进程级，前台与 KbSync 共用）。 */
        val jwAuthBusy = AtomicBoolean(false)

        private val guard = Any()
        private val observers = mutableListOf<(AuthState) -> Unit>()
        fun addObserver(o: (AuthState) -> Unit) = synchronized(guard) { observers.add(o) }
        fun removeObserver(o: (AuthState) -> Unit) = synchronized(guard) { observers.remove(o) }
        private fun notifyObserversLocked() {
            val st = AuthState(jwGen, jwOwner, stateVersion)
            val copy = observers.toList()
            io.execute { copy.forEach { try { it(st) } catch (_: Exception) {} } }
        }
        private var jwGen = 0L
        private var jwOwner: String? = null
        private var sdGen = 0L
        private var sdOwner: String? = null
        private var stateVersion = 0L

        /** 持久化未确认：预写/清理失败或状态无法确认时置位，禁止恢复旧认证。 */
        @Volatile var persistenceUnconfirmed = false

        fun jwState(): AuthState = synchronized(guard) { AuthState(jwGen, jwOwner, stateVersion) }
        fun sdState(): AuthState = synchronized(guard) { AuthState(sdGen, sdOwner, stateVersion) }

        /** 提交点：锁内 bump gen 并更新 owner，零磁盘 I/O。返回新状态。 */
        fun jwCommitPoint(newOwner: String?): AuthState = synchronized(guard) {
            jwGen++; jwOwner = newOwner; stateVersion++; notifyObserversLocked()
            AuthState(jwGen, jwOwner, stateVersion)
        }

        fun sdCommitPoint(newOwner: String?): AuthState = synchronized(guard) {
            sdGen++; sdOwner = newOwner; stateVersion++
            AuthState(sdGen, sdOwner, stateVersion)
        }

        /** 冷启动 guard 初始化：owner 为空时从持久化账号恢复（pending/remember 已由调用方校验）。 */
        fun jwInitFromDisk(user: String?) = synchronized(guard) {
            if (jwOwner == null && !user.isNullOrBlank()) { jwOwner = user; stateVersion++; notifyObserversLocked() }
        }

        /** 登录 commit 失败回滚：owner 置 null，gen 不回退。 */
        fun jwRollbackOwner() = synchronized(guard) { jwOwner = null; stateVersion++ }
        fun sdRollbackOwner() = synchronized(guard) { sdOwner = null; stateVersion++ }

        /** 写回授权：gen+owner 双校验与入队原子化；过期拒绝入队。 */
        fun enqueueJwIfCurrent(gen0: Long, owner0: String?, task: () -> Unit): Boolean =
            synchronized(guard) {
                if (owner0 == null || jwGen != gen0 || jwOwner != owner0) false
                else { io.execute(task); true }
            }

        fun enqueueSdIfCurrent(gen0: Long, owner0: String?, task: () -> Unit): Boolean =
            synchronized(guard) {
                if (owner0 == null || sdGen != gen0 || sdOwner != owner0) false
                else { io.execute(task); true }
            }

        /** sd 退出原子提交+清理入队：清理绑定本次 gen，执行时 gen 已变（新登录）则跳过。 */
        fun jwAccept(task: (AuthState) -> Unit): AuthState = synchronized(guard) {
            jwGen++; jwOwner = null; stateVersion++; notifyObserversLocked()
            val tx = AuthState(jwGen, null, stateVersion)
            try { io.execute { task(tx) } } catch (e: Exception) {
                persistenceUnconfirmed = true; throw e
            }
            tx
        }
        fun sdAccept(task: (AuthState) -> Unit): AuthState = synchronized(guard) {
            sdGen++; sdOwner = null; stateVersion++; notifyObserversLocked()
            val tx = AuthState(sdGen, null, stateVersion)
            try { io.execute { task(tx) } } catch (e: Exception) {
                persistenceUnconfirmed = true; throw e
            }
            tx
        }
        /** 绑定事务 gen 设置 owner，过期事务不得设置。 */
        fun jwSetOwner(gen: Long, owner: String): Boolean = synchronized(guard) {
            if (jwGen != gen) false else { jwOwner = owner; stateVersion++; notifyObserversLocked(); true }
        }
        fun sdSetOwner(gen: Long, owner: String): Boolean = synchronized(guard) {
            if (sdGen != gen) false else { sdOwner = owner; stateVersion++; notifyObserversLocked(); true }
        }

        /** 终态分离：cleanup 只做清理返回成败，onResult 只交付结果（success/superseded/failed），最多一次。 */
        fun sdLogoutCommit(cleanup: () -> Boolean, onResult: (String) -> Unit): AuthState = synchronized(guard) {
            sdGen++; sdOwner = null; stateVersion++; notifyObserversLocked()
            val boundGen = sdGen
            val done = java.util.concurrent.atomic.AtomicBoolean(false)
            fun terminal(result: String) {
                if (done.compareAndSet(false, true)) {
                    try { onResult(result) } catch (_: Exception) {}
                }
            }
            try {
                io.execute {
                    if (sdState().gen != boundGen) terminal("superseded")
                    else {
                        val ok = try { cleanup() } catch (_: Exception) { false }
                        if (ok) terminal("success")
                        else { persistenceUnconfirmed = true; terminal("cleanup_failed") }
                    }
                }
            } catch (e: Exception) {
                persistenceUnconfirmed = true
                terminal("submit_failed")
            }
            AuthState(sdGen, null, stateVersion)
        }

        /** 无条件入队（清理任务等权威顺序任务）。 */
        fun enqueue(task: () -> Unit) { io.execute(task) }
    }
}
