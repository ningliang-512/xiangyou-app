package com.ning.xiangyou

import android.os.SystemClock
import android.system.Os
import android.system.OsConstants
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicLong

/**
 * S2 rev2 第二节：诊断记录。独立于 UnconfirmedRecords 的判定，不参与恢复判断。
 *
 * 写入语义（rev2 第二节，定死）：
 * - 调用线程同步追加；每条追加写完后对诊断文件 fd.sync()。
 * - 删除中断窗口的暂停确认另外对诊断目录做目录同步；目录同步失败则该次暂停确认不算已落盘。
 * - 单独的 diagLock；不获取 persistLock；diagLock 内不调用 mark、clear、editor.commit()。
 * - 序号由进程内 AtomicLong 分配，从 1 开始；在 diagLock 外分配，落盘顺序可能与序号顺序不同，以序号为准。
 * - 追加失败、sync 失败、目录同步失败分别计数（AtomicLong）。失败不抛回生产路径。
 * - 当前文件上限 1 MiB；达到上限时改名为唯一的上一份，最多保留当前 + 一份上一份。
 * - 轮转失败则停止追加、失败计数加 1，不删除已有诊断文件。
 * - 从删除窗口暂停确认到冷启动读回之前禁止轮转（以持久文件 s2_diag_rotation_hold 表示）。
 *
 * 文件名：s2_diag_current.log、s2_diag_prev_<n>.log、s2_diag_rotation_hold。
 * 不使用 auth_unconfirmed_jw / auth_unconfirmed_sd 及其 .tmp 名称。
 * 不记录凭证值、密码、Cookie。txId 是明文 pending 标记，注释写明非敏感。
 */
internal object S2Diag {
    const val TAG = "S2Tx"
    const val CURRENT_NAME = "s2_diag_current.log"
    const val PREV_PREFIX = "s2_diag_prev_"
    const val HOLD_NAME = "s2_diag_rotation_hold"
    const val LIMIT_BYTES = 1024L * 1024L

    private val diagLock = Any()
    private val seqGen = AtomicLong(1)
    private val prevCounter = AtomicLong(0)

    val appendFailures = AtomicLong(0)
    val syncFailures = AtomicLong(0)
    val dirSyncFailures = AtomicLong(0)

    @Volatile private var dir: File? = null
    /** 生产降频（0.21.10）：常规成功事件不落盘不打 logcat，失败/事务证据照常。 */
    val suppressedRoutine = AtomicLong(0)
    private val startupRecorded = java.util.concurrent.atomic.AtomicBoolean(false)

    private fun isRoutine(event: String, result: String): Boolean =
        event == "apply_before" ||
            (event == "apply_after" && result == "RETURNED") ||
            event == "persistLock"

    private fun shouldSuppress(event: String, result: String): Boolean =
        !BuildConfig.DEBUG && isRoutine(event, result)
    /** 轮转失败后本进程停止追加。 */
    @Volatile private var appendStopped = false

    fun bind(filesDir: File) {
        dir = filesDir
    }

    fun failureCount(): Long = appendFailures.get() + syncFailures.get() + dirSyncFailures.get()

    private fun clean(v: String?): String {
        if (v == null) return "-"
        val s = v.replace('\n', '_').replace('\r', '_').replace(' ', '_').replace('\t', '_')
        return if (s.isEmpty()) "-" else s
    }

    private fun line(seq: Long, side: String, entry: String, event: String, result: String, detail: String?): String {
        val sb = StringBuilder()
        sb.append("seq=").append(seq)
        sb.append(" elapsed=").append(SystemClock.elapsedRealtime())
        sb.append(" thread=").append(clean(Thread.currentThread().name))
        sb.append(" side=").append(clean(side))
        sb.append(" entry=").append(clean(entry))
        sb.append(" event=").append(clean(event))
        sb.append(" result=").append(clean(result))
        if (detail != null) sb.append(' ').append(detail.replace('\n', '_').replace('\r', '_'))
        sb.append('\n')
        return sb.toString()
    }

    private fun mirror(text: String, result: String = "") {
        // 生产只镜像失败类，常规记录不刷 logcat
        if (!BuildConfig.DEBUG &&
            !result.contains("FALSE") && !result.contains("EXCEPTION") &&
            !result.contains("MISSING") && !result.contains("COMMIT_FALSE")) return
        try { Log.i(TAG, text.trimEnd('\n')) } catch (_: Throwable) { }
    }

    /**
     * 不抛错包装：捕获 Throwable，只增加失败计数（追加失败计数），不向外抛。
     * 观测点统一经此调用。
     */
    inline fun safe(block: () -> Unit) {
        try {
            block()
        } catch (_: Throwable) {
            appendFailures.incrementAndGet()
        }
    }

    /** 普通记录。永不抛出。 */
    fun record(side: String, entry: String, event: String, result: String, detail: String? = null) {
        if (shouldSuppress(event, result)) { suppressedRoutine.incrementAndGet(); return }
        try {
            val seq = seqGen.getAndIncrement()
            val text = line(seq, side, entry, event, result, detail)
            mirror(text, result)
            appendSynced(text, allowRotation = true)
        } catch (_: Throwable) {
            appendFailures.incrementAndGet()
        }
    }

    /** 只分配序号，不写。 */
    fun allocSeq(): Long = try { seqGen.getAndIncrement() } catch (_: Throwable) { -1L }

    /** 用已分配的序号写一条记录。永不抛出。 */
    fun recordSeq(seq: Long, side: String, entry: String, event: String, result: String, detail: String? = null) {
        if (shouldSuppress(event, result)) { suppressedRoutine.incrementAndGet(); return }
        try {
            val text = line(seq, side, entry, event, result, detail)
            mirror(text, result)
            appendSynced(text, allowRotation = true)
        } catch (_: Throwable) {
            appendFailures.incrementAndGet()
        }
    }

    /** 追加并 fd.sync()。返回两者是否都成功。 */
    private fun appendSynced(text: String, allowRotation: Boolean): Boolean {
        synchronized(diagLock) {
            val base = dir ?: run { appendFailures.incrementAndGet(); return false }
            if (appendStopped) { appendFailures.incrementAndGet(); return false }
            val current = File(base, CURRENT_NAME)
            val bytes = text.toByteArray(Charsets.UTF_8)
            val size = if (current.exists()) current.length() else 0L
            if (size + bytes.size > LIMIT_BYTES) {
                val held = File(base, HOLD_NAME).exists()
                if (held || !allowRotation) {
                    // 禁止轮转期间已达上限：不轮转、不追加，该次观测缺失。
                    appendFailures.incrementAndGet()
                    return false
                }
                if (!rotate(base, current)) {
                    appendStopped = true
                    appendFailures.incrementAndGet()
                    return false
                }
            }
            try {
                FileOutputStream(current, true).use { out ->
                    try {
                        out.write(bytes)
                        out.flush()
                    } catch (t: Throwable) {
                        appendFailures.incrementAndGet()
                        return false
                    }
                    try {
                        out.fd.sync()
                    } catch (t: Throwable) {
                        syncFailures.incrementAndGet()
                        return false
                    }
                }
            } catch (t: Throwable) {
                appendFailures.incrementAndGet()
                return false
            }
            return true
        }
    }

    /** 调用方持 diagLock。改名为唯一上一份，再删除更旧的上一份，最多保留一份上一份。失败不删除已有诊断文件。 */
    private fun rotate(base: File, current: File): Boolean {
        return try {
            var prev: File
            do {
                prev = File(base, PREV_PREFIX + System.currentTimeMillis() + "_" + prevCounter.incrementAndGet() + ".log")
            } while (prev.exists())
            if (!current.renameTo(prev)) return false
            val olds = base.listFiles { f -> f.name.startsWith(PREV_PREFIX) && f.name != prev.name } ?: emptyArray()
            var ok = true
            for (o in olds) {
                if (!o.delete()) ok = false
            }
            ok
        } catch (_: Throwable) {
            false
        }
    }

    private fun syncDirOf(base: File): Boolean = try {
        val fd = Os.open(base.absolutePath, OsConstants.O_RDONLY, 0)
        try {
            Os.fsync(fd)
        } finally {
            Os.close(fd)
        }
        true
    } catch (_: Throwable) {
        false
    }

    /**
     * 删除中断窗口暂停确认。返回 true 仅当：该行已追加、fd.sync() 成功、目录同步成功。
     * 写入前先持久化轮转禁止标记。已达上限且不能轮转时返回 false（窗口覆盖不算成立）。
     */
    fun pauseConfirmation(side: String, entry: String, window: String, detail: String?): Boolean {
        return try {
            val base = dir ?: run { appendFailures.incrementAndGet(); return false }
            synchronized(diagLock) {
                val hold = File(base, HOLD_NAME)
                if (!hold.exists()) {
                    try {
                        FileOutputStream(hold).use { it.write(1); it.fd.sync() }
                    } catch (_: Throwable) {
                        appendFailures.incrementAndGet()
                        return false
                    }
                    if (!syncDirOf(base)) {
                        dirSyncFailures.incrementAndGet()
                        return false
                    }
                }
            }
            val seq = seqGen.getAndIncrement()
            val text = line(seq, side, entry, "pause_confirmation", "PAUSED", "window=" + window + (if (detail != null) " " + detail else ""))
            mirror(text, "PAUSED")
            if (!appendSynced(text, allowRotation = false)) return false
            val ok = synchronized(diagLock) { syncDirOf(base) }
            if (!ok) {
                dirSyncFailures.incrementAndGet()
                return false
            }
            true
        } catch (_: Throwable) {
            appendFailures.incrementAndGet()
            false
        }
    }

    /**
     * 冷启动读回：若存在轮转禁止标记，读取诊断文件中的暂停确认并记录读回结果，然后解除禁止。
     * 在恢复判断之前调用。
     */
    fun coldStartReadback() {
        try {
            val base = dir ?: return
            val hold = File(base, HOLD_NAME)
            if (!hold.exists()) return
            var found = false
            var last = "-"
            val files = ArrayList<File>()
            files.add(File(base, CURRENT_NAME))
            base.listFiles { f -> f.name.startsWith(PREV_PREFIX) }?.forEach { files.add(it) }
            for (f in files) {
                if (!f.isFile) continue
                try {
                    f.forEachLine { l ->
                        if (l.contains(" event=pause_confirmation ")) { found = true; last = l.substringAfter("window=").substringBefore(' ') }
                    }
                } catch (_: Throwable) { }
            }
            record("-", "启动检查", "cold_start_readback", if (found) "PAUSE_CONFIRMATION_FOUND" else "PAUSE_CONFIRMATION_MISSING", "window=" + last)
            synchronized(diagLock) {
                hold.delete()
                if (!syncDirOf(base)) dirSyncFailures.incrementAndGet()
            }
        } catch (_: Throwable) {
            appendFailures.incrementAndGet()
        }
    }

    // ---- 只读出口，供测试读取，不给界面，不改变状态 ----

    fun sessionFlag(side: String): Boolean =
        if (side == "jw") CryptoStore.jwSession.persistenceUnconfirmed else CryptoStore.sdSession.persistenceUnconfirmed

    fun independentUnconfirmed(side: String): Boolean =
        if (side == "jw") UnconfirmedRecords.jwUnconfirmed() else UnconfirmedRecords.sdUnconfirmed()

    fun externalFlag(side: String): Boolean =
        if (side == "jw") CryptoStore.persistenceUnconfirmed else CryptoStore.sdPersistenceUnconfirmed

    /** 启动时，在恢复判断之前，分别记录会话标志和独立记录状态。 */
    fun recordStartup(where: String) {
        // 每进程只记一次（init 与 onCreate 双调用去重，少两次 UI 线程 fsync）
        if (!startupRecorded.compareAndSet(false, true)) return
        safe {
            coldStartReadback()
            for (side in listOf("jw", "sd")) {
                val sess = sessionFlag(side)
                val ind = independentUnconfirmed(side)
                val ext = externalFlag(side)
                record(side, "启动检查", "startup_state", "RECORDED", "where=" + where + " sessionFlag=" + sess + " independentUnconfirmed=" + ind + " externalFlag=" + ext + " diagFailures=" + failureCount())
            }
        }
    }
}
