package com.ning.xiangyou

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.widget.FrameLayout
import org.json.JSONObject

/** JS 桥（P0-5 从 MainActivity 拆出，26 个方法协议不变）。 */
class Bridge(
    private val activity: Activity,
    private val container: () -> FrameLayout,
    private val store: CryptoStore,
    private val shuidian: ShuidianClient,
    private val chaoxing: ChaoxingClient,
    private val lextong: LextongClient,
    private val jwWebLogin: () -> JwWebLogin,
    private val reply: (String, JSONObject) -> Unit,
    private val runAsync: (String, () -> JSONObject) -> Unit
) {


    /** 第3项 Cookie 生命周期：仅清教务域 CookieManager（best-effort），禁止 removeAllCookies。 */
    private fun clearJwCookies() {
        val cm = CookieManager.getInstance()
        val existing = cm.getCookie(ChaoxingClient.BASE) ?: return
        existing.split(";").forEach { part ->
            val name = part.trim().substringBefore("=")
            if (name.isNotBlank())
                cm.setCookie(ChaoxingClient.BASE, "$name=; Max-Age=0; Path=/")
        }
        cm.flush()
    }

    /** 当前登录状态（不含任何密码）。 */
    @JavascriptInterface
    fun getState(cbId: String) {
        val version = try {
            activity.packageManager.getPackageInfo(activity.packageName, 0).versionName
        } catch (e: Exception) {
            "?"
        }
        reply(
            cbId, JSONObject()
                .put("ok", true)
                // A7 双维度：local=本机存了凭证，sessionReady=内存会话已恢复（冷启动恢复≠服务器认证有效，
                // 真正 auth 须经实际请求确认，由刷新结果体现）；getState 只读内存/存储，不发网络
                .put("sdLocal", store.get("shuidian_openid") != null)
                .put("sdSessionReady", shuidian.userName != null)
                .put("shuidianLoggedIn", shuidian.userName != null || store.get("shuidian_openid") != null)
                .put("shuidianUser", shuidian.userName ?: store.get("shuidian_user") ?: "")
                .put("jwLocal", store.get("jiaowu_user") != null)
                .put("jwSessionReady", chaoxing.userName != null)
                .put("jwLoggedIn", chaoxing.userName != null || store.get("jiaowu_user") != null)
                .put("jwUser", chaoxing.userName ?: store.get("jiaowu_user") ?: "")
                // 退出意图未完成（退出失败/进程被杀）：JS 据此保持刷新门控，不得自动恢复旧账号
                .put("jwLogoutPending", store.hasPending())
                .put("jwGen", CryptoStore.jwState().gen)
                .put("jwOwner", CryptoStore.jwState().owner ?: JSONObject.NULL)
                .put("authVersion", CryptoStore.jwState().version)
                .put("persistenceUnconfirmed", CryptoStore.persistenceUnconfirmed)
                .put("ywtbUser", store.get("ywtb_user") ?: "")
                .put(
                    "notifyGranted",
                    Build.VERSION.SDK_INT < 33 ||
                        activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                        PackageManager.PERMISSION_GRANTED
                )
                .put("version", version ?: "?")
        )
    }

    @JavascriptInterface
    fun requestNotifyPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            activity.runOnUiThread {
                activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
            }
        }
    }

    /** 发一条系统通知。id 由 JS 侧按事件类型固定，天然防重复堆叠。 */
    @JavascriptInterface
    fun notify(id: Int, title: String, body: String) {
        if (Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        NotifyHelper.notify(activity, id, title, body)
    }

    @JavascriptInterface
    fun shuidianLogin(cbId: String, user: String, pass: String, remember: Boolean) {
        CryptoStore.sdAccept { tx ->
          try {
            shuidian.login(user.trim(), pass)
            if (remember) {
                store.put("shuidian_user", user.trim())
                store.put("shuidian_pass", pass)
                store.put("shuidian_openid", shuidian.openId)
                store.put("shuidian_cookies", shuidian.cookieJson())
            } else {
                store.clear("shuidian_pass")
                store.clear("shuidian_openid")
                store.clear("shuidian_cookies")
            }
            if (!CryptoStore.sdSetOwner(tx.gen, user.trim())) {
                reply(cbId, JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
            } else {
                val rooms = try { shuidian.fetchRooms() } catch (_: Exception) { null }
                reply(cbId, JSONObject().put("ok", true)
                    .put("rooms", rooms ?: org.json.JSONArray())
                    .put("roomsError", rooms == null))
            }
          } catch (e: Exception) {
            reply(cbId, JSONObject().put("ok", false).put("error", e.message ?: "水电登录失败"))
          }
        }
    }

    /** 用已保存会话刷新余额；会话失效时用保存的账号密码自动重登一次。 */
    @JavascriptInterface
    fun shuidianBalance(cbId: String) {
        runAsync(cbId) {
            try {
                JSONObject().put("rooms", shuidian.fetchRooms())
            } catch (e: Exception) {
                val user = store.get("shuidian_user")
                val pass = store.get("shuidian_pass")
                if (user.isNullOrBlank() || pass.isNullOrBlank()) throw e
                val sd0 = CryptoStore.sdState()
                shuidian.login(user, pass)
                val oid = shuidian.openId; val cj = shuidian.cookieJson()
                CryptoStore.enqueueSdIfCurrent(sd0.gen, sd0.owner) {
                    store.put("shuidian_openid", oid); store.put("shuidian_cookies", cj)
                }
                JSONObject().put("rooms", shuidian.fetchRooms())
            }
        }
    }

    /** 教务登录（学号+新系统密码），记住时加密存本机。 */
    @JavascriptInterface
    fun jwLogin(cbId: String, user: String, pass: String, remember: Boolean) {
        if (CryptoStore.persistenceUnconfirmed || store.hasPending()) {
            reply(cbId, JSONObject().put("ok", false).put("error", "旧凭证清理未确认，请先退出后重试"))
            return
        }
        if (!store.tryBeginJwAuth()) {
            reply(cbId, JSONObject().put("ok", false).put("error", "教务登录或退出进行中，请稍后再试"))
            return
        }
        try {
            CryptoStore.jwAccept { tx ->
            try {
                chaoxing.login(user.trim(), pass)
                val persisted = if (remember) {
                    store.persistJwLogin(user.trim(), pass, chaoxing.cookieJson(), true)
                } else {
                    store.persistJwLogin(user.trim(), null, null, false)
                }
                if (!persisted) {
                    CryptoStore.jwRollbackOwner()
                    chaoxing.restore(null, null)
                    throw SourceException("登录状态保存失败，请重试")
                }
                if (!CryptoStore.jwSetOwner(tx.gen, user.trim())) {
                    reply(cbId, JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
                } else {
                    if (!remember) activity.runOnUiThread { clearJwCookies() }
                    reply(cbId, JSONObject().put("ok", true))
                }
            } catch (e: Exception) {
                reply(cbId, JSONObject().put("ok", false).put("error", e.message ?: "教务登录失败"))
            } finally {
                store.endJwAuth()
            }
            }
        } catch (e: Exception) {
            // 执行器拒绝任务等提交异常：任务内 finally 进不去，这里释放门控并回调失败
            store.endJwAuth()
            reply(cbId, JSONObject().put("ok", false).put("error", "教务登录启动失败，请重试"))
        }
    }

    /**
     * 取教务数据页 HTML。formJson 为空走 GET，否则 POST 表单。
     * 会话失效（返回登录页）时用保存的账号密码自动重登一次再取；
     * 重登触发验证码则直接报错，不无限重试。
     */
    @JavascriptInterface
    fun jwFetch(cbId: String, path: String, formJson: String) {
        runAsync(cbId) {
            val form = if (formJson.isBlank()) null else {
                val obj = JSONObject(formJson)
                obj.keys().asSequence().associateWith { obj.optString(it) }
            }
            val st0 = CryptoStore.jwState()
            var res = chaoxing.fetch(path, form)
            if (res.optBoolean("loginPage")) {
                if (CryptoStore.persistenceUnconfirmed || store.hasPending()) {
                    throw SourceException("旧凭证清理未确认，请先退出后重试")
                }
                val user = store.get("jiaowu_user")
                val pass = store.get("jiaowu_pass")
                if (user.isNullOrBlank() || pass.isNullOrBlank()) {
                    throw SourceException("教务登录失效：去课表页重新登录")
                }
                val snap = ChaoxingClient()
                snap.login(user, pass)
                // 网络返回后重新校验：仍当前才发布内存会话并独立入队写回
                val published = CryptoStore.enqueueJwIfCurrent(st0.gen, st0.owner) {
                    chaoxing.restore(user, snap.cookieJson())
                    if (store.jwRemember()) store.put("jiaowu_cookies", snap.cookieJson())
                }
                if (!published) throw SourceException("会话已变更，请重试")
                res = snap.fetch(path, form)
                if (res.optBoolean("loginPage")) {
                    throw SourceException("教务登录失效：自动重登后仍被要求登录，可能需要验证码验证")
                }
            } else if (store.jwRemember()) {
                val cj = chaoxing.cookieJson()
                CryptoStore.enqueueJwIfCurrent(st0.gen, st0.owner) {
                    store.put("jiaowu_cookies", cj)
                }
            }
            res
        }
    }

    /** 隐藏 WebView 渲染取数（JS 异步表格兜底）。 */
    @JavascriptInterface
    fun jwRenderFetch(cbId: String, path: String) {
        RenderFetcher(activity, container(), chaoxing) { id, json -> reply(id, json) }.fetch(cbId, path)
    }

    /** 打开 App 内网页登录（过滑块用），成功后回调。 */
    @JavascriptInterface
    fun jwWebLogin(cbId: String, user: String, pass: String, remember: Boolean) {
        jwWebLogin().open(cbId, user.trim(), pass, remember)
    }

    /** 业务缓存加密存储（Keystore AES-GCM）：课表/考试/成绩/操行分/设置等。 */
    @JavascriptInterface
    fun secureGet(key: String): String = store.get("biz_$key") ?: ""

    @JavascriptInterface
    fun secureSet(key: String, value: String) { store.put("biz_$key", value) }

    @JavascriptInterface
    fun secureDel(key: String) { store.clear("biz_$key") }

    /** 小组件投影数据（JS 算好今日课程后写入，加密存储）。 */
    @JavascriptInterface
    fun setWidgetData(json: String) {
        store.put(TodayWidget.KEY_DATA, json)
        TodayWidget.refreshAll(activity)
    }

    @JavascriptInterface
    fun lxtCaptcha(cbId: String, mobile: String) {
        runAsync(cbId) { JSONObject().put("ok", true).put("img", lextong.captcha(mobile.trim())) }
    }

    @JavascriptInterface
    fun lxtLogin(cbId: String, mobile: String, password: String, code: String) {
        runAsync(cbId) {
            lextong.login(mobile.trim(), password, code.trim())
            store.put("lxt_token", lextong.tokenValue())
            store.put("lxt_host", lextong.hostValue())
            store.put("lxt_student", lextong.studentIdValue())
            JSONObject().put("ok", true).put("host", lextong.hostValue())
        }
    }

    @JavascriptInterface
    fun lxtProbe(cbId: String) {
        runAsync(cbId) { JSONObject().put("ok", true).put("balance", lextong.balance()) }
    }

    @JavascriptInterface
    fun lxtLogout(cbId: String) {
        lextong.logout()
        store.clear("lxt_token"); store.clear("lxt_host"); store.clear("lxt_student")
        reply(cbId, JSONObject().put("ok", true))
    }

    @JavascriptInterface
    fun lxtState(cbId: String) {
        reply(cbId, JSONObject().put("ok", true)
            .put("loggedIn", lextong.tokenValue() != null))
    }

    /** 后台课表同步开关 + 学期（供后台任务带 xnxq 参数）。 */
    @JavascriptInterface
    fun setBgSync(enabled: Boolean, semester: String) {
        store.put(KbSync.KEY_ENABLED, if (enabled) "1" else "0")
        if (semester.isNotBlank()) store.put(KbSync.KEY_SEMESTER, semester)
        KbSync.schedule(activity)
    }

    @JavascriptInterface
    fun jwLogout(cbId: String) {
        if (!store.tryBeginJwAuth()) {
            reply(cbId, JSONObject().put("ok", false).put("error", "教务登录进行中，稍后再退出"))
            return
        }
        // pending 同步预写（队列外，N3 原则）；随后 gen bump 撤销旧授权，
        // 清理进 FIFO 顺序域，回调驱动释放门控（禁同步等待）
        val marked = store.putPendingSync()
        CryptoStore.jwAccept {
            chaoxing.restore(null, null)
            var error: String? = null
            try {
                val cleared = listOf("jiaowu_user", "jiaowu_pass", "jiaowu_cookies", "jw_remember")
                    .map { try { store.clearSync(it) } catch (_: Exception) { false } }
                try { activity.runOnUiThread { clearJwCookies() } } catch (_: Exception) {}
                error = when {
                    !marked -> "退出标记保存失败，跨重启保护未建立，重启后需重新登录"
                    !cleared.all { it } -> "凭证清理未完成，重启后需重新登录"
                    !store.clearPendingSync() -> "退出状态保存失败，重启后需重新登录"
                    else -> null
                }
            } catch (e: Exception) {
                error = e.message ?: e.javaClass.simpleName
            }
            CryptoStore.persistenceUnconfirmed = error != null
            store.endJwAuth()
            reply(cbId, if (error == null) JSONObject().put("ok", true)
                else JSONObject().put("ok", false).put("error", error))
        }
    }

    /** 操行分：一网通办 SSO + 学工系统取数（隐藏 WebView）。 */
    @JavascriptInterface
    fun conductFetch(cbId: String, user: String, pass: String, remember: Boolean) {
        ConductFetcher(activity, container(), store) { id, json -> reply(id, json) }.fetch(cbId, user.trim(), pass, remember)
    }

    @JavascriptInterface
    fun hygieneFetch(cbId: String, user: String, pass: String, remember: Boolean) {
        ConductFetcher(activity, container(), store) { id, json -> reply(id, json) }.fetch(cbId, user.trim(), pass, remember,
            pageUrl = "https://xg.eduzhyx.cn/wise/pages/ssgl/ssbx/wsjcjg",
            apiPath = "/api/flySource-ssgl/wsjc/queryDataPage",
            domKeywords = listOf("卫生", "检查", "宿舍"))
    }

    @JavascriptInterface
    fun conductLogout(cbId: String) {
        store.clear("ywtb_user")
        store.clear("ywtb_pass")
        store.clear("ywtb_refresh")
        reply(cbId, JSONObject().put("ok", true))
    }

    @JavascriptInterface
    fun shuidianLogout(cbId: String) {
        CryptoStore.sdLogoutCommit({
            shuidian.restore(null, null, null)
            listOf("shuidian_user", "shuidian_pass", "shuidian_openid", "shuidian_cookies")
                .map { try { store.clearSync(it) } catch (_: Exception) { false } }.all { it }
        }, { result ->
            reply(cbId, when (result) {
                "success" -> JSONObject().put("ok", true)
                "superseded" -> JSONObject().put("ok", false).put("error", "退出已被新登录取代")
                else -> JSONObject().put("ok", false).put("error", "水电凭证清理未完成")
            })
        })
    }
}
