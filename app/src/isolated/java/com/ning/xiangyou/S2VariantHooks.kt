package com.ning.xiangyou

import android.os.SystemClock
import java.io.File

/**
 * 隔离测试变体的门控与异常注入。只存在于 src/isolated，生产变体编译期不包含本文件。
 *
 * 默认关闭：只有应用私有目录（filesDir）中存在对应门控文件时才动作。
 * 等待有超时（30 秒，实施时选定）；超时后继续原路径并记录超时。超时的一次不算停在目标窗口。
 * 等待期间门控文件被删除则视为释放。
 *
 * 门控文件：
 * - s2_gate_apply_before / s2_gate_apply_after：put()/clear() 的 apply() 调用点之前 / 返回之后
 * - s2_gate_delete_window_a / s2_gate_delete_window_b：删除中断窗口 A / B
 * - s2_gate_read_sd / s2_gate_read_jw：水电 / 教务读取竞态
 * - s2_gate_inject_before_commit：同一 try 内、editor.commit() 之前注入异常（不等待）
 */
internal class S2InjectedBeforeCommitException : RuntimeException("S2 injected before editor.commit()")

internal object S2VariantHooks {
    const val GATES_COMPILED_IN = true
    const val TIMEOUT_MS = 30_000L
    private const val POLL_MS = 50L

    @Volatile private var dir: File? = null

    fun bind(filesDir: File) {
        dir = filesDir
    }

    private fun gateFileName(point: String): String? = when (point) {
        "apply_before" -> "s2_gate_apply_before"
        "apply_after" -> "s2_gate_apply_after"
        "delete_window_a" -> "s2_gate_delete_window_a"
        "delete_window_b" -> "s2_gate_delete_window_b"
        "read_sd" -> "s2_gate_read_sd"
        "read_jw" -> "s2_gate_read_jw"
        else -> null
    }

    fun gate(point: String, side: String, entry: String) {
        try {
            val base = dir ?: return
            val name = gateFileName(point) ?: return
            val f = File(base, name)
            val present = f.exists()
            S2Diag.record(side, entry, "gate", if (present) "GATE_FILE_PRESENT" else "GATE_FILE_ABSENT", "point=" + point + " file=" + name)
            if (!present) return
            val isWindow = point == "delete_window_a" || point == "delete_window_b"
            var persisted = false
            if (isWindow) {
                // 暂停后先把暂停确认落盘（追加 + fd.sync + 目录同步），供结束进程前读回。
                persisted = S2Diag.pauseConfirmation(side, entry, point, "point=" + point)
                S2Diag.record(side, entry, "pause_confirmation_persisted", if (persisted) "TRUE" else "FALSE", "point=" + point)
            }
            val start = SystemClock.elapsedRealtime()
            var timedOut = false
            while (f.exists()) {
                if (SystemClock.elapsedRealtime() - start >= TIMEOUT_MS) { timedOut = true; break }
                try { Thread.sleep(POLL_MS) } catch (_: InterruptedException) { Thread.currentThread().interrupt(); break }
            }
            val waited = SystemClock.elapsedRealtime() - start
            if (timedOut) {
                S2Diag.record(side, entry, "gate_wait", "TIMEOUT", "point=" + point + " waitedMs=" + waited + " stoppedInWindow=false")
            } else {
                S2Diag.record(side, entry, "gate_wait", "RELEASED", "point=" + point + " waitedMs=" + waited + (if (isWindow) " pauseConfirmationPersisted=" + persisted else ""))
            }
        } catch (_: Throwable) {
            S2Diag.appendFailures.incrementAndGet()
        }
    }

    /** 同一 try 内、editor.commit() 之前调用。门控文件存在时记录 injected=true、commitCalled=false 并抛出。 */
    fun beforeCommit(side: String, entry: String) {
        val base = dir ?: return
        val present = try { File(base, "s2_gate_inject_before_commit").exists() } catch (_: Throwable) { false }
        if (!present) return
        S2Diag.record(side, entry, "inject_before_commit", "INJECTED", "injected=true commitCalled=false")
        throw S2InjectedBeforeCommitException()
    }
}
