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
 * 风险7 S6 s2b 模拟器实测驱动，合成数据。只在 s3-impl 隔离副本、
 * 只碰 emulator-5554（AVD s2b，外部编排核对）。每项单独方法、
 * 单独进程。播种后启动真实 MainActivity，index.html 启动分类与
 * 恢复面板按钮经 WebView evaluateJavascript 驱动，断言磁盘凭证/
 * 代际号/JS 意图与界面门控。覆盖启动 1A 自动恢复、分支 4 选项
 * 1/2、分支 3、分支 2、旧数据迁移后分支 4（尾巴1）、U 独立
 * 记录 R4 拒绝。U 含 S2 独立记录
 * 使真实 pending 1A 走 R4 persistence_unconfirmed，不降级清理。
 */
@RunWith(AndroidJUnit4::class)
class S6RecoveryUiDeviceTest {

    private fun ctx() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun log(m: String) { Log.i("S6Test", "EVIDENCE $m") }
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

    private fun seed(
        store: CryptoStore, user: String?, epoch: String?,
        pending: Boolean, intentOwner: String?
    ) {
        if (user != null) {
            assertTrue(store.putSync("jiaowu_user", user))
            assertTrue(store.putSync("jiaowu_pass", "synthetic-pass"))
            assertTrue(store.putSync("jiaowu_cookies", "synthetic-cookies"))
            assertTrue(store.putSync("jw_remember", "1"))
        }
        if (epoch != null) assertTrue(store.putSync(CryptoStore.KEY_JW_AUTH_EPOCH, epoch))
        if (pending) {
            assertTrue(prefs(ctx()).edit()
                .putString(CryptoStore.KEY_JW_TX_PENDING, "synthetic-legacy-tx").commit())
        }
        val intent = if (intentOwner == null) """{"at":1}"""
            else """{"at":1,"owner":"$intentOwner"}"""
        assertTrue(store.putSync("biz_jw_logout_pending", intent))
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
            "confirm:document.getElementById('jw-recover-confirm-logout').style.display," +
            "retain:document.getElementById('jw-recover-retain').style.display})"
    ))

    private fun waitFor(desc: String, cond: (JSONObject) -> Boolean): JSONObject {
        val deadline = System.currentTimeMillis() + 20000
        var last: JSONObject? = null
        while (System.currentTimeMillis() < deadline) {
            try {
                last = uiState()
                if (cond(last)) return last
            } catch (e: Exception) {
                // 页面未就绪，继续轮询
            }
            Thread.sleep(300)
        }
        throw AssertionError("等待超时: $desc last=$last")
    }

    private fun click(id: String) {
        eval("document.getElementById('$id').click(); 'clicked'")
        Thread.sleep(500)
    }

    private fun intentGone(store: CryptoStore) = store.get("biz_jw_logout_pending") == null

    @Test
    fun d01Startup1AAutoRecoveryCleared() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1", pending = true, intentOwner = "user-a")
        launch()
        val st = waitFor("1A cleared hold released") { !it.getBoolean("loginDisabled") }
        Thread.sleep(500)
        assertTrue(intentGone(store))
        assertEquals(null, store.get("jiaowu_user"))
        assertFalse(store.hasPending())
        val epoch = store.get(CryptoStore.KEY_JW_AUTH_EPOCH)
        assertTrue(epoch != null && epoch != "epoch-1")
        log("d01 startup1A cleared intentGone=true userGone=true epochChanged=true panel=${st.getString("panel")}")
    }

    @Test
    fun d02Branch4Option2ConditionalCleared() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1", pending = false, intentOwner = null)
        launch()
        waitFor("branch4 startup hold") { it.getBoolean("loginDisabled") && it.getString("recover") == "flex" }
        assertEquals("user-a", store.get("jiaowu_user"))
        click("jw-recover-logout")
        val panel = waitFor("branch4 panel") { it.getString("panel") == "block" }
        assertTrue(panel.getString("msg").contains("user-a"))
        assertFalse(panel.getString("confirm") == "none")
        click("jw-recover-confirm-logout")
        waitFor("opt2 cleared hold released") { !it.getBoolean("loginDisabled") }
        Thread.sleep(500)
        assertTrue(intentGone(store))
        assertEquals(null, store.get("jiaowu_user"))
        val epoch = store.get(CryptoStore.KEY_JW_AUTH_EPOCH)
        assertTrue(epoch != null && epoch != "epoch-1")
        log("d02 branch4opt2 cleared intentGone=true userGone=true epochChanged=true")
    }

    @Test
    fun d03Branch4Option1Retain() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1", pending = false, intentOwner = null)
        launch()
        waitFor("branch4 startup hold") { it.getBoolean("loginDisabled") }
        click("jw-recover-logout")
        waitFor("branch4 panel") { it.getString("panel") == "block" }
        click("jw-recover-retain")
        waitFor("retain hold released") { !it.getBoolean("loginDisabled") }
        Thread.sleep(500)
        assertTrue(intentGone(store))
        assertEquals("user-a", store.get("jiaowu_user"))
        assertEquals("epoch-1", store.get(CryptoStore.KEY_JW_AUTH_EPOCH))
        log("d03 branch4opt1 retain intentGone=true userKept=true epochSame=true")
    }

    @Test
    fun d04Branch3DifferentAccountRetainOnly() {
        val store = freshStore()
        seed(store, "user-b", "epoch-1", pending = false, intentOwner = "user-a")
        launch()
        waitFor("branch3 startup hold") { it.getBoolean("loginDisabled") }
        click("jw-recover-logout")
        val panel = waitFor("branch3 panel") { it.getString("panel") == "block" }
        assertTrue(panel.getString("msg").contains("user-b"))
        assertEquals("none", panel.getString("confirm"))
        click("jw-recover-retain")
        waitFor("branch3 retain hold released") { !it.getBoolean("loginDisabled") }
        Thread.sleep(500)
        assertTrue(intentGone(store))
        assertEquals("user-b", store.get("jiaowu_user"))
        assertEquals("epoch-1", store.get(CryptoStore.KEY_JW_AUTH_EPOCH))
        log("d04 branch3 retainOnly intentGone=true userBKept=true")
    }

    @Test
    fun d05Branch2NoCredentials() {
        val store = freshStore()
        seed(store, null, "epoch-2", pending = false, intentOwner = null)
        launch()
        waitFor("branch2 startup hold") { it.getBoolean("loginDisabled") }
        click("jw-recover-logout")
        waitFor("branch2 hold released") { !it.getBoolean("loginDisabled") }
        Thread.sleep(500)
        assertTrue(intentGone(store))
        assertEquals(null, store.get("jiaowu_user"))
        log("d05 branch2 intentGone=true noCleanup=true")
    }

    @Test
    fun d06EpochMissingMigratesBranch4() {
        val store = freshStore()
        // 升级旧数据：有凭证、无代际号、仅 JS 退出意图。启动快照
        // 迁移代际号后按分支 4 处理（尾巴1），不再卡 1B epoch_missing。
        seed(store, "user-a", null, pending = false, intentOwner = null)
        launch()
        waitFor("branch4 startup hold") {
            it.getBoolean("loginDisabled") && it.getString("recover") == "flex"
        }
        val migrated = store.get(CryptoStore.KEY_JW_AUTH_EPOCH)
        assertTrue("启动快照应已迁移代际号", !migrated.isNullOrEmpty())
        assertEquals("user-a", store.get("jiaowu_user"))
        click("jw-recover-logout")
        val panel = waitFor("branch4 panel") { it.getString("panel") == "block" }
        assertTrue(panel.getString("msg").contains("user-a"))
        assertFalse(panel.getString("confirm") == "none")
        assertFalse(panel.getString("retain") == "none")
        click("jw-recover-confirm-logout")
        waitFor("opt2 cleared hold released") { !it.getBoolean("loginDisabled") }
        Thread.sleep(500)
        assertTrue(intentGone(store))
        assertEquals(null, store.get("jiaowu_user"))
        val epoch = store.get(CryptoStore.KEY_JW_AUTH_EPOCH)
        assertTrue(epoch != null && epoch != migrated)
        log("d06 epochMissingMigrated=true branch4 cleared=true intentGone=true")
    }

    @Test
    fun d07UnconfirmedRecordR4Refused() {
        val store = freshStore()
        seed(store, "user-a", "epoch-1", pending = true, intentOwner = "user-a")
        assertTrue(UnconfirmedRecords.markJw())
        try {
            launch()
            val panel = waitFor("R4 panel") { it.getString("panel") == "block" }
            assertTrue(panel.getString("msg").contains("持久化结果未确认"))
            assertTrue(panel.getBoolean("loginDisabled"))
            assertFalse(intentGone(store))
            assertEquals("user-a", store.get("jiaowu_user"))
            assertEquals("epoch-1", store.get(CryptoStore.KEY_JW_AUTH_EPOCH))
            assertTrue(store.hasPending())
            log("d07 unconfirmedRecord R4 refused retained=true intentKept=true")
        } finally {
            UnconfirmedRecords.clearJw()
        }
    }
}
