package com.ning.xiangyou

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * 风险7尾巴3：.clearing 最终删除 sync 间隙的重启语义实测（合成数据，s2b）。
 * 进程被杀本身不回滚未 sync 的删除（页缓存仍在），掉电回滚无法在模拟机
 * 真实复现；故直接构造间隙的两种重启后文件状态并断言判定：
 * - 删除生效：四文件皆不在 -> 已确认（clear 只在 commit()=true 后调用，
 *   事务确实已提交，判定与事实一致）；
 * - 删除回滚：.clearing 重现 -> 未确认（保守误报）。
 * 另测完整 clear 与 companion-only 分支收尾。
 */
@RunWith(AndroidJUnit4::class)
class Tail3GapDeviceTest {

    private fun ctx() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun log(m: String) { Log.i("Tail3Test", "EVIDENCE $m") }
    private fun f(name: String) = File(ctx().filesDir, name)

    private fun fresh() {
        UnconfirmedRecords.bind(ctx().filesDir)
        for (n in listOf(UnconfirmedRecords.JW_NAME, UnconfirmedRecords.SD_NAME)) {
            for (suffix in listOf("", ".tmp", ".clearing", ".clearing.tmp")) {
                f(n + suffix).delete()
            }
        }
        assertFalse(UnconfirmedRecords.jwUnconfirmed())
        assertFalse(UnconfirmedRecords.sdUnconfirmed())
    }

    /** 构造 clear 中段状态：原记录已删（其 syncDir 已成功）、.clearing 在。 */
    private fun seedMidClearJw() {
        fresh()
        assertTrue(UnconfirmedRecords.markJw())
        assertTrue(UnconfirmedRecords.jwUnconfirmed())
        assertTrue(f(UnconfirmedRecords.JW_NAME + ".clearing").createNewFile())
        assertTrue(f(UnconfirmedRecords.JW_NAME).delete())
        assertFalse(f(UnconfirmedRecords.JW_NAME + ".tmp").exists())
        // 窗口 A/B 状态：原记录不在、伴随在 -> 仍未确认。
        assertTrue(UnconfirmedRecords.jwUnconfirmed())
    }

    @Test fun g01FinalDeleteEffectiveReadsConfirmed() {
        seedMidClearJw()
        // 间隙内终止且最终删除生效：四文件皆不在。
        assertTrue(f(UnconfirmedRecords.JW_NAME + ".clearing").delete())
        assertFalse(UnconfirmedRecords.jwUnconfirmed())
        log("g01 finalDeleteEffective confirmed=true")
    }

    @Test fun g02FinalDeleteRolledBackReadsUnconfirmed() {
        seedMidClearJw()
        // 间隙内掉电且最终删除回滚：.clearing 重现（此处即未删状态）。
        assertTrue(f(UnconfirmedRecords.JW_NAME + ".clearing").exists())
        assertTrue(UnconfirmedRecords.jwUnconfirmed())
        // 后续一次正常 clear 可收尾，不永久未确认。
        assertTrue(UnconfirmedRecords.clearJw())
        assertFalse(UnconfirmedRecords.jwUnconfirmed())
        log("g02 finalDeleteRolledBack unconfirmed=true laterClearOk=true")
    }

    @Test fun g03FullClearAndNothingPresentClear() {
        fresh()
        assertTrue(UnconfirmedRecords.markJw())
        assertTrue(UnconfirmedRecords.clearJw())
        assertFalse(UnconfirmedRecords.jwUnconfirmed())
        for (suffix in listOf("", ".tmp", ".clearing", ".clearing.tmp")) {
            assertFalse(f(UnconfirmedRecords.JW_NAME + suffix).exists())
        }
        assertTrue(UnconfirmedRecords.clearJw())
        assertFalse(UnconfirmedRecords.jwUnconfirmed())
        log("g03 fullClear=true nothingPresentClear=true fourAbsent=true")
    }

    @Test fun g04CompanionOnlyClearSd() {
        fresh()
        assertTrue(f(UnconfirmedRecords.SD_NAME + ".clearing").createNewFile())
        assertTrue(UnconfirmedRecords.sdUnconfirmed())
        assertTrue(UnconfirmedRecords.clearSd())
        assertFalse(UnconfirmedRecords.sdUnconfirmed())
        assertFalse(f(UnconfirmedRecords.SD_NAME + ".clearing").exists())
        log("g04 companionOnly unconfirmed=true clearOk=true confirmedAfter=true")
    }
}
