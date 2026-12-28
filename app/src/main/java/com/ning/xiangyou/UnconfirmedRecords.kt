package com.ning.xiangyou

import java.io.File
import android.system.Os
import android.system.OsConstants
import java.io.FileOutputStream

/**
 * secure_store 之外的独立持久未确认记录。
 * 文件存在、临时文件残留、伴随文件或其临时文件残留、或无法确认其不存在，都按未确认处理。
 * 文件内容不作为可信依据，也不写入凭证。
 *
 * 窗口 A/B 修复：删除原记录之前先持久落下伴随文件 <name>.clearing。
 * 伴随文件只在原记录的删除已经同步成功、且原记录和原记录 .tmp 都不在之后才删。
 * 先删伴随文件 .tmp，最后删伴随文件。
 *
 * 尾巴间隙（伴随文件最终删除后、最后 syncDir 前进程终止/掉电）评估结论（2026-12-27，
 * evidence/tail3-gap-20261227.md）：不消除，语义无害。clear 的全部调用点都在
 * SharedPreferences commit() 返回 true 之后（commitLogin/commitClear/writeAuthIfNoPending），
 * 即事务已提交才删记录；且原记录删除的 syncDir 已在删伴随文件之前成功。重启后两种
 * 结果都与事实一致：伴随文件删除生效 -> 四文件皆不在 -> 已确认（事务确实已提交）；
 * 删除被掉电回滚 -> 伴随文件重现 -> 未确认（保守误报，可由后续事务清除）。
 * 不存在「事务未提交却被判已确认」的路径，前提是 clear 永不被 commit 成功之外的
 * 路径调用——新增调用点必须守住这条不变量。消除间隙需改「文件不在=已确认」口径
 * （如持久确认标记/代际文件），会把初装与存量用户的「无文件」变成永久未确认或
 * 引入标记删除侧的同类间隙，代价与新风险大于收益，故保留。
 */
internal object UnconfirmedRecords {
    const val JW_NAME = "auth_unconfirmed_jw"
    const val SD_NAME = "auth_unconfirmed_sd"

    @Volatile private var dir: File? = null

    fun bind(filesDir: File) {
        dir = filesDir
    }

    fun jwUnconfirmed(): Boolean = present(JW_NAME)

    fun sdUnconfirmed(): Boolean = present(SD_NAME)

    /** 临时诊断：四个记录文件逐个存在性（只读，不改状态）。 */
    fun fileStates(name: String): String {
        val base = dir ?: return "目录未绑定"
        return try {
            listOf(name, "$name.tmp", "$name.clearing", "$name.clearing.tmp")
                .joinToString("\n") { n -> "$n：${if (File(base, n).exists()) "存在" else "不存在"}" }
        } catch (e: Exception) {
            "读取异常 ${e.javaClass.simpleName}"
        }
    }

    fun markJw(): Boolean = mark(JW_NAME)

    fun markSd(): Boolean = mark(SD_NAME)

    fun clearJw(): Boolean {
        val ok = clear(JW_NAME)
        if (!ok) CryptoStore.jwSession.markPersistenceUnconfirmed()
        return ok
    }

    fun clearSd(): Boolean {
        val ok = clear(SD_NAME)
        if (!ok) CryptoStore.sdSession.markPersistenceUnconfirmed()
        return ok
    }

    private fun present(name: String): Boolean {
        val base = dir ?: return true
        return try {
            val file = File(base, name)
            val tmp = File(base, "$name.tmp")
            val clearing = File(base, "$name.clearing")
            val clearingTmp = File(base, "$name.clearing.tmp")
            file.exists() || tmp.exists() || clearing.exists() || clearingTmp.exists() || !base.canRead()
        } catch (_: Exception) {
            true
        }
    }

    private fun sideOf(name: String) = if (name == JW_NAME) "jw" else "sd"

    private fun states(base: File?, name: String): String {
        if (base == null) return "fileExists=unknown tmpExists=unknown clearingExists=unknown clearingTmpExists=unknown"
        return try {
            "fileExists=" + File(base, name).exists() +
                " tmpExists=" + File(base, "$name.tmp").exists() +
                " clearingExists=" + File(base, "$name.clearing").exists() +
                " clearingTmpExists=" + File(base, "$name.clearing.tmp").exists()
        } catch (_: Exception) {
            "fileExists=unknown tmpExists=unknown clearingExists=unknown clearingTmpExists=unknown"
        }
    }

    /** 只记录，不抛出，不再次调用 mark/clear，不改变返回值。 */
    private fun s2rec(name: String, entry: String, branch: String, ret: Boolean, base: File?, extra: String = "") {
        S2Diag.safe {
            S2Diag.record(sideOf(name), entry, "branch", branch, "return=" + ret + " " + states(base, name) + (if (extra.isEmpty()) "" else " " + extra))
        }
    }

    private fun absent(f: File): Boolean = !f.exists()

    private fun deleteIfPresent(f: File): Boolean {
        if (!f.exists()) return true
        if (f.delete()) return !f.exists()
        return !f.exists()
    }

    /**
     * 与 mark() 相同的落盘方式：写 <name>.clearing.tmp，fsync，rename 成 <name>.clearing，再 syncDir。
     * 伴随文件已经在时，不再 rename 覆盖，改为打开它 fsync，再 syncDir。
     * mark() 不调用这里，也不删除伴随文件。
     */
    private fun persistCompanion(base: File, name: String): Boolean {
        val clearing = File(base, "$name.clearing")
        val clearingTmp = File(base, "$name.clearing.tmp")
        return try {
            if (clearing.exists()) {
                FileOutputStream(clearing, true).use { out ->
                    out.fd.sync()
                }
                if (!syncDir(base, name)) return false
                return clearing.exists()
            }
            FileOutputStream(clearingTmp).use { out ->
                out.write(1)
                out.fd.sync()
            }
            if (!clearingTmp.renameTo(clearing)) {
                return false
            }
            if (!syncDir(base, name)) return false
            clearing.exists()
        } catch (_: Exception) {
            false
        }
    }

    /** 伴随文件已不在、最后一次 syncDir 失败或同步后四个文件又有在时：先重写伴随，失败再 mark 写回原记录。 */
    private fun reLeave(base: File, name: String): String {
        if (persistCompanion(base, name)) return "COMPANION_REWRITE_OK"
        val rewritten = mark(name)
        return if (rewritten) "MARK_REWRITE_OK" else "BOTH_REWRITE_FAILED"
    }

    private fun fourAbsent(base: File, name: String): Boolean =
        absent(File(base, name)) &&
            absent(File(base, "$name.tmp")) &&
            absent(File(base, "$name.clearing")) &&
            absent(File(base, "$name.clearing.tmp"))

    private fun mark(name: String): Boolean {
        val base = dir ?: run {
            s2rec(name, "mark", "DIR_UNBOUND", false, null)
            return false
        }
        val file = File(base, name)
        val tmp = File(base, "$name.tmp")
        return try {
            if (file.exists()) {
                s2rec(name, "mark", "ALREADY_EXISTS", true, base)
                return true
            }
            FileOutputStream(tmp).use { out ->
                out.write(1)
                out.fd.sync()
            }
            if (!tmp.renameTo(file)) {
                val r = file.exists()
                s2rec(name, "mark", "RENAME_FAILED", r, base, "targetExistsAtCheck=" + r)
                return r
            }
            if (!syncDir(base, name)) {
                s2rec(name, "mark", "DIR_SYNC_FAILED", false, base)
                return false
            }
            val r = file.exists()
            s2rec(name, "mark", "WRITE_RENAME_SYNC_DONE", r, base)
            r
        } catch (e: Exception) {
            s2rec(name, "mark", "EXCEPTION", false, base, "exception=" + e.javaClass.name)
            false
        }
    }

    private fun clear(name: String): Boolean {
        val base = dir ?: run {
            s2rec(name, "clear", "DIR_UNBOUND", false, null)
            return false
        }
        val file = File(base, name)
        val tmp = File(base, "$name.tmp")
        val clearing = File(base, "$name.clearing")
        val clearingTmp = File(base, "$name.clearing.tmp")
        var hadSignal = false
        return try {
            val originalPresent = file.exists() || tmp.exists()
            val companionPresent = clearing.exists() || clearingTmp.exists()
            hadSignal = originalPresent || companionPresent

            if (!originalPresent && !companionPresent) {
                val synced = syncDir(base, name)
                val gone = fourAbsent(base, name)
                val ok = synced && gone
                s2rec(name, "clear", if (ok) "NOTHING_PRESENT_SYNCED" else "NOTHING_PRESENT_SYNC_FAILED_OR_REAPPEARED", ok, base, "syncDir=" + synced)
                return ok
            }

            if (originalPresent) {
                val existed = clearing.exists()
                if (!persistCompanion(base, name)) {
                    s2rec(name, "clear", if (existed) "COMPANION_EXISTING_SYNC_FAILED" else "COMPANION_WRITE_FAILED", false, base)
                    return false
                }
                if (!deleteIfPresent(file)) {
                    s2rec(name, "clear", "DELETE_FAILED_FILE_PRESENT", false, base)
                    return false
                }
                if (!deleteIfPresent(tmp)) {
                    s2rec(name, "clear", "DELETE_FAILED_TMP_PRESENT", false, base)
                    return false
                }
                if (file.exists() || tmp.exists()) {
                    s2rec(name, "clear", "DELETE_FAILED_FILE_OR_TMP_PRESENT", false, base)
                    return false
                }
                // 窗口 A：原记录和原记录 .tmp 已确认不在，删除后的 syncDir 尚未成功返回。此时伴随文件必须已经持久存在。
                s2rec(name, "clear", "WINDOW_A_BEFORE_SYNC", false, base)
                S2VariantHooks.gate("delete_window_a", sideOf(name), "clear")
                val synced = syncDir(base, name)
                if (!synced || file.exists() || tmp.exists()) {
                    // 窗口 B：删除后的 syncDir 失败，或同步后原记录、原记录 .tmp 又在，写回之前。伴随文件不删。
                    s2rec(name, "clear", "WINDOW_B_BEFORE_REWRITE", false, base, "syncDir=" + synced)
                    S2VariantHooks.gate("delete_window_b", sideOf(name), "clear")
                    val rewritten = mark(name)
                    s2rec(name, "clear", "DIR_SYNC_FAILED_OR_REAPPEARED", false, base, "syncDir=" + synced + " rewriteOk=" + rewritten)
                    return false
                }
            }

            // 先删伴随文件 .tmp，最后删伴随文件。
            if (!deleteIfPresent(clearingTmp) && clearingTmp.exists()) {
                s2rec(name, "clear", "COMPANION_TMP_DELETE_FAILED", false, base)
                return false
            }
            if (clearingTmp.exists()) {
                s2rec(name, "clear", "COMPANION_TMP_DELETE_FAILED", false, base)
                return false
            }
            if (!deleteIfPresent(clearing) && clearing.exists()) {
                s2rec(name, "clear", "COMPANION_DELETE_FAILED", false, base)
                return false
            }
            if (clearing.exists()) {
                s2rec(name, "clear", "COMPANION_DELETE_FAILED", false, base)
                return false
            }

            val syncedFinal = syncDir(base, name)
            if (!syncedFinal || !fourAbsent(base, name)) {
                val releave = reLeave(base, name)
                s2rec(name, "clear", "FINAL_SYNC_FAILED_OR_REAPPEARED_" + releave, false, base, "syncDir=" + syncedFinal)
                return false
            }
            s2rec(name, "clear", "DELETED", true, base, "syncDir=true")
            true
        } catch (e: Exception) {
            var releave = "NOT_ATTEMPTED"
            if (hadSignal) {
                releave = try { reLeave(base, name) } catch (_: Exception) { "BOTH_REWRITE_FAILED" }
            }
            s2rec(name, "clear", "EXCEPTION", false, base, "exception=" + e.javaClass.name + " releave=" + releave)
            false
        }
    }

    private fun syncDir(base: File, name: String): Boolean {
        val r = try {
            val fd = Os.open(base.absolutePath, OsConstants.O_RDONLY, 0)
            try {
                Os.fsync(fd)
            } finally {
                Os.close(fd)
            }
            true
        } catch (_: Exception) {
            false
        }
        S2Diag.safe { S2Diag.record(sideOf(name), "syncDir", "syncDir_return", if (r) "TRUE" else "FALSE") }
        return r
    }
}
