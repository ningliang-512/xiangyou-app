package com.ning.xiangyou

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * 风险7 S7 s2b 模拟器实测，合成数据，只碰 emulator-5554（AVD s2b）。
 * e01 U 面板+重新读取（U 仍 true 保持面板）；e02 两步确认重启——
 * 第二次点击结束应用进程，instrumentation 随进程死亡，外部编排
 * 核对 pid 消失后重新拉起；e03 重启后核对凭证/pending/意图未删、
 * U 独立记录仍在故面板再现（如实缺口，不清除记录改口径）。
 */
@RunWith(AndroidJUnit4::class)
class S7UnconfirmedPanelDeviceTest {

    private fun ctx() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun log(m: String) { Log.i("S7Test", "EVIDENCE $m") }
    private fun prefs(c: Context) = c.getSharedPreferences("secure_store", Context.MODE_PRIVATE)

    private fun freshStore(): CryptoStore {
        val c = ctx()
        assertTrue(prefs(c).edit().clear().commit())
        UnconfirmedRecords.bind(c.filesDir)
        UnconfirmedRecords.clearJw()
        UnconfirmedRecords.clearSd()
        CryptoStore.epochMigrationFailed = false
        CryptoStore.jwPendingOrigin = JwPendingOrigin.UNKNOWN
        CryptoStore.jwPendingOriginTxId = null
        assertFalse(CryptoStore.jwAuthBusy.get())
        return CryptoStore(c)
    }

    private fun seedUnconfirmed(store: CryptoStore) {
        assertTrue(store.putSync("jiaowu_user", "user-a"))
        assertTrue(store.putSync("jiaowu_pass", "synthetic-pass"))
        assertTrue(store.putSync("jiaowu_cookies", "synthetic-cookies"))
        assertTrue(store.putSync("jw_remember", "1"))
        assertTrue(store.putSync(CryptoStore.KEY_JW_AUTH_EPOCH, "epoch-1"))
        assertTrue(prefs(ctx()).edit()
            .putString(CryptoStore.KEY_JW_TX_PENDING, "synthetic-legacy-tx").commit())
        assertTrue(store.putSync("biz_jw_logout_pending", """{"at":1,"owner":"user-a"}"""))
        assertTrue(UnconfirmedRecords.markJw())
    }

    private fun findWebView(v: View): WebView? {
        if (v is WebView) return v
        if (v is ViewGroup) {
            for (i in 0 until v.childCount) {
                val r = findWebView(v.getChildAt(i))
                if (r != null) return r
            }
        }
        return null
    }

    private lateinit var webView: WebView

    private fun launch() {
        val instr = InstrumentationRegistry.getInstrumentation()
        val intent = Intent(ctx(), MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val activity: Activity = instr.startActivitySync(intent)
        instr.waitForIdleSync()
        var found: WebView? = null
        instr.runOnMainSync { found = findWebView(activity.window.decorView) }
        assertTrue("WebView 未找到", found != null)
        webView = found!!
    }

    private fun eval(js: String): String {
        val latch = CountDownLatch(1)
        var result = ""
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            webView.evaluateJavascript(js) { v ->
                result = v ?: ""
                latch.countDown()
            }
        }
        assertTrue("evaluateJavascript 超时: $js", latch.await(10, TimeUnit.SECONDS))
        val parsed = JSONTokener(result).nextValue()
        return if (parsed is String) parsed else result
    }

    private fun uiState(): JSONObject = JSONObject(eval(
        "JSON.stringify({" +
            "panel:document.getElementById('jw-recover-panel').style.display," +
            "msg:document.getElementById('jw-recover-msg').textContent," +
            "loginDisabled:document.getElementById('jw-login-btn').disabled," +
            "recover:document.getElementById('jw-recover-wrap').style.display," +
            "restart:document.getElementById('jw-recover-restart').style.display," +
            "restartText:document.getElementById('jw-recover-restart').textContent," +
            "reread:document.getElementById('jw-recover-reread').style.display," +
            "retain:document.getElementById('jw-recover-retain').style.display," +
            "confirm:document.getElementById('jw-recover-confirm-logout').style.display})"
    ))

    private fun waitFor(desc: String, cond: (JSONObject) -> Boolean): JSONObject {
        val deadline = System.currentTimeMillis() + 20000
        var last: JSONObject? = null
        while (System.currentTimeMillis() < deadline) {
            try {
                last = uiState()
                if (cond(last)) return last
            } catch (e: Exception) {
            }
            Thread.sleep(300)
        }
        throw AssertionError("等待超时: $desc last=$last")
    }

    private fun click(id: String) {
        eval("document.getElementById('$id').click(); 'clicked'")
        Thread.sleep(600)
    }

    private fun assertRetained(store: CryptoStore) {
        assertEquals("user-a", store.get("jiaowu_user"))
        assertEquals("epoch-1", store.get(CryptoStore.KEY_JW_AUTH_EPOCH))
        assertTrue(store.hasPending())
        assertTrue(store.get("biz_jw_logout_pending") != null)
    }

    @Test
    fun e01UnconfirmedPanelAndReread() {
        val store = freshStore()
        seedUnconfirmed(store)
        try {
            launch()
            val panel = waitFor("U panel") {
                it.getString("panel") == "block" && it.getString("restart") != "none"
            }
            assertTrue(panel.getString("msg").contains("持久化结果未确认"))
            assertTrue(panel.getString("msg").contains("没有删除凭证"))
            assertTrue(panel.getBoolean("loginDisabled"))
            assertEquals("flex", panel.getString("recover"))
            assertEquals("none", panel.getString("retain"))
            assertEquals("none", panel.getString("confirm"))
            assertTrue(panel.getString("reread") != "none")
            assertRetained(store)
            click("jw-recover-reread")
            val again = waitFor("U panel after reread") {
                it.getString("panel") == "block" && it.getString("restart") != "none"
                    && it.getString("msg").contains("已重新读取")
            }
            assertTrue(again.getBoolean("loginDisabled"))
            assertRetained(store)
            log("e01 panel+reread U kept retained=true restartVisible=true")
        } finally {
            UnconfirmedRecords.clearJw()
        }
    }

    @Test
    fun e02ConfirmedRestartKillsProcess() {
        val store = freshStore()
        seedUnconfirmed(store)
        launch()
        waitFor("U panel") {
            it.getString("panel") == "block" && it.getString("restart") != "none"
        }
        click("jw-recover-restart")
        val armed = waitFor("restart armed") {
            it.getString("restartText") == "确认重新启动"
        }
        assertTrue(armed.getString("msg").contains("不删除凭证"))
        assertRetained(store)
        log("e02 restart armed, confirming now (process should die)")
        // 第二次点击经 Bridge.jwRestartApp 结束进程；本 instrumentation
        // 随应用进程死亡，外部编排核对 pid 与重启后状态（e03）。
        eval("document.getElementById('jw-recover-restart').click(); 'clicked'")
        Thread.sleep(5000)
        throw AssertionError("确认重启后进程未结束")
    }

    @Test
    fun e03AfterRestartStateRetained() {
        // 不 freshStore：核对 e02 重启前播种的磁盘状态原样保留。
        val c = ctx()
        UnconfirmedRecords.bind(c.filesDir)
        val store = CryptoStore(c)
        try {
            assertRetained(store)
            assertTrue(UnconfirmedRecords.jwUnconfirmed())
            launch()
            val panel = waitFor("U panel after restart") {
                it.getString("panel") == "block" && it.getString("restart") != "none"
            }
            assertTrue(panel.getString("msg").contains("持久化结果未确认"))
            assertTrue(panel.getBoolean("loginDisabled"))
            assertRetained(store)
            log("e03 afterRestart retained=true panelAgain=true (independent record persists)")
        } finally {
            UnconfirmedRecords.clearJw()
        }
    }
}
