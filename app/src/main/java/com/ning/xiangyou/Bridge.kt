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
        val jwAuthSnap = try {
            store.jwAuthSnapshot()
        } catch (_: Exception) {
            JwAuthSnapshot(null, true, null, false, true, false)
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
                // 磁盘身份与可信代际号。迁移失败或代际号不可信时 jwAuthEpoch 为 null。
                .put("jwAuthIdentity", jwAuthSnap.identity ?: JSONObject.NULL)
                .put("jwAuthEpoch", jwAuthSnap.epoch ?: JSONObject.NULL)
                .put("sdAuthPending", store.hasSdPending())
                .put("sdPersistenceUnconfirmed", CryptoStore.sdPersistenceUnconfirmed)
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
        // 快照客户端登录：commit+setOwner 成功前不碰共享客户端/共享凭证，
        // 被新事务取代时旧 Cookie/openId 无处泄漏（A5 阶段3 §四）
        try {
            store.sdAcceptTx { tx ->
                try {
                    val snap = ShuidianClient()
                    snap.login(user.trim(), pass)
                    val rooms = try { snap.fetchRooms() } catch (_: Exception) { null }
                    val entries: Map<String, String?> = if (remember) mapOf(
                        "shuidian_user" to user.trim(),
                        "shuidian_pass" to pass,
                        "shuidian_openid" to snap.openId,
                        "shuidian_cookies" to snap.cookieJson()
                    ) else mapOf(
                        "shuidian_user" to user.trim(),
                        "shuidian_pass" to null,
                        "shuidian_openid" to null,
                        "shuidian_cookies" to null
                    )
                    when (store.persistSdLogin(tx, entries)) {
                        TxCommitResult.SUPERSEDED ->
                            reply(cbId, JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
                        TxCommitResult.FAILED -> {
                            CryptoStore.sdRollbackOwner(tx.gen)
                            reply(cbId, JSONObject().put("ok", false).put("error", "登录状态保存失败，请重试"))
                        }
                        TxCommitResult.COMMITTED ->
                            if (!CryptoStore.sdSetOwner(tx.gen, user.trim())) {
                                reply(cbId, JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
                            } else {
                                shuidian.restore(snap.openId, user.trim(), snap.cookieJson())
                                reply(cbId, JSONObject().put("ok", true)
                                    .put("rooms", rooms ?: org.json.JSONArray())
                                    .put("roomsError", rooms == null))
                            }
                    }
                } catch (e: Exception) {
                    reply(cbId, JSONObject().put("ok", false).put("error", e.message ?: "水电登录失败"))
                }
            }
        } catch (e: Exception) {
            reply(cbId, JSONObject().put("ok", false).put("error", "水电登录启动失败，请重试"))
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
                // 自动重登隔离共享客户端（A5 阶段3 §四）：快照登录+取数，
                // 网络返回后重新校验 gen+owner，授权后才在 FIFO 发布共享状态；
                // 被新登录/退出取代则旧 Cookie/openId 不进共享存储
                val sd0 = CryptoStore.sdState()
                val snap = ShuidianClient()
                snap.login(user, pass)
                val rooms = snap.fetchRooms()
                val oid = snap.openId; val cj = snap.cookieJson()
                val published = CryptoStore.enqueueSdIfCurrent(sd0.gen, sd0.owner) {
                    shuidian.restore(oid, user, cj)
                    store.putSdAuth(mapOf("shuidian_openid" to oid, "shuidian_cookies" to cj))
                }
                if (!published) throw SourceException("水电会话已变更，请重试")
                JSONObject().put("rooms", rooms)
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
            store.jwAcceptTx { tx ->
            try {
                // 快照客户端登录：persist+setOwner 成功前不碰共享客户端，
                // 被取代/保存失败时不靠无条件 restore 补救（A5 阶段3 §三）
                val snap = ChaoxingClient()
                snap.login(user.trim(), pass)
                val result = if (remember) {
                    store.persistJwLogin(tx, user.trim(), pass, snap.cookieJson(), true)
                } else {
                    store.persistJwLogin(tx, user.trim(), null, null, false)
                }
                when (result) {
                    TxCommitResult.SUPERSEDED ->
                        reply(cbId, JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
                    TxCommitResult.FAILED -> {
                        CryptoStore.jwRollbackOwner(tx.gen)
                        reply(cbId, JSONObject().put("ok", false).put("error", "登录状态保存失败，请重试"))
                    }
                    TxCommitResult.COMMITTED ->
                        if (!CryptoStore.jwSetOwner(tx.gen, user.trim())) {
                            // 凭证已落盘但新事务 pending 已建立：冷启动被 pending 挡住，A 不复活
                            reply(cbId, JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
                        } else {
                            chaoxing.restore(user.trim(), snap.cookieJson())
                            if (!remember) activity.runOnUiThread { clearJwCookies() }
                            reply(cbId, JSONObject().put("ok", true))
                        }
                }
            } catch (e: Exception) {
                reply(cbId, JSONObject().put("ok", false).put("error", e.message ?: "教务登录失败"))
            } finally {
                store.endJwAuth()
            }
            }
        } catch (e: Exception) {
            // pending 落盘失败/执行器拒绝等准入异常：任务内 finally 进不去，
            // 这里释放门控并回调失败（pending 已写入时保留，冷启动 fail-closed）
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
                    if (store.jwRemember()) store.putJwAuth(mapOf("jiaowu_cookies" to snap.cookieJson()))
                }
                if (!published) throw SourceException("会话已变更，请重试")
                res = snap.fetch(path, form)
                if (res.optBoolean("loginPage")) {
                    throw SourceException("教务登录失效：自动重登后仍被要求登录，可能需要验证码验证")
                }
            } else if (store.jwRemember()) {
                val cj = chaoxing.cookieJson()
                CryptoStore.enqueueJwIfCurrent(st0.gen, st0.owner) {
                    store.putJwAuth(mapOf("jiaowu_cookies" to cj))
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
        // 退出事务（A5 阶段3 §二/§六）：准入串行写 pending→gen 推进→FIFO 清理；
        // 所有路径经 finish 统一收尾，门控恰好释放一次、callback 恰好一次；
        // 提交失败 pending 保留不伪报成功，冷启动 fail-closed
        val finished = java.util.concurrent.atomic.AtomicBoolean(false)
        fun finish(result: String) {
            if (finished.compareAndSet(false, true)) {
                try {
                    reply(cbId, when (result) {
                        "success" -> JSONObject().put("ok", true)
                        "superseded" -> JSONObject().put("ok", false).put("error", "退出已被新登录取代")
                        "submit_failed" -> JSONObject().put("ok", false)
                            .put("error", "退出启动失败，重启后需重新登录")
                        "failed" -> JSONObject().put("ok", false)
                            .put("error", "退出标记保存失败，跨重启保护未建立，重启后需重新登录")
                        else -> JSONObject().put("ok", false)
                            .put("error", "凭证清理未完成，重启后需重新登录")
                    })
                } finally {
                    store.endJwAuth()
                }
            }
        }
        try {
            store.jwLogoutTx({ tx ->
                // 清理绑定本事务：磁盘条件清除成功后才清内存会话，
                // 被新事务取代时 commitClear 返回 SUPERSEDED 且不碰共享客户端
                val r = store.clearJwCredentials(tx)
                if (r == TxCommitResult.COMMITTED) {
                    CryptoStore.jwSession.runIfCurrent(tx.gen) {
                        chaoxing.restore(null, null)
                        try { activity.runOnUiThread { clearJwCookies() } } catch (_: Exception) {}
                    }
                }
                r
            }, { result -> finish(result) })
        } catch (e: Exception) {
            finish("submit_failed")
        }
    }

    /**
     * 条件清理：仅供恢复流程在用户显式确认退出当前账号后调用。
     * expectedIdentity / expectedEpoch 必须来自确认界面所依据的同一次 getState。
     * 任何拒绝都不清理，也不降级为无条件 jwLogout。
     */
    @JavascriptInterface
    fun jwConditionalLogout(cbId: String, expectedIdentity: String, expectedEpoch: String) {
        if (expectedIdentity.isEmpty() || expectedEpoch.isEmpty()) {
            reply(cbId, JSONObject().put("ok", false).put("result", "state_unknown"))
            return
        }
        if (!store.tryBeginJwAuth()) {
            reply(cbId, JSONObject().put("ok", false).put("result", "busy"))
            return
        }
        val finished = java.util.concurrent.atomic.AtomicBoolean(false)
        fun finish(result: String) {
            if (finished.compareAndSet(false, true)) {
                try {
                    reply(cbId, when (result) {
                        "success" -> JSONObject().put("ok", true).put("result", "cleared")
                        "superseded" -> JSONObject().put("ok", false).put("result", "superseded")
                        "submit_failed" -> JSONObject().put("ok", false).put("result", "submit_failed")
                        "failed" -> JSONObject().put("ok", false).put("result", "failed")
                        "cleanup_failed" -> JSONObject().put("ok", false).put("result", "cleanup_failed")
                        else -> JSONObject().put("ok", false).put("result", result)
                    })
                } finally {
                    store.endJwAuth()
                }
            }
        }
        try {
            val sync = store.jwConditionalLogout(expectedIdentity, expectedEpoch, { tx ->
                val r = store.clearJwCredentials(tx)
                if (r == TxCommitResult.COMMITTED) {
                    CryptoStore.jwSession.runIfCurrent(tx.gen) {
                        chaoxing.restore(null, null)
                        try { activity.runOnUiThread { clearJwCookies() } } catch (_: Exception) {}
                    }
                }
                r
            }, { result -> finish(result) })
            if (sync != null) finish(sync)
        } catch (e: Exception) {
            finish("submit_failed")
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
        // 与教务同一退出终态模型：success/superseded/cleanup_failed/submit_failed/failed
        try {
            store.sdLogoutTx({ tx ->
                val r = store.clearSdCredentials(tx)
                if (r == TxCommitResult.COMMITTED) {
                    CryptoStore.sdSession.runIfCurrent(tx.gen) { shuidian.restore(null, null, null) }
                }
                r
            }, { result ->
                reply(cbId, when (result) {
                    "success" -> JSONObject().put("ok", true)
                    "superseded" -> JSONObject().put("ok", false).put("error", "退出已被新登录取代")
                    "failed" -> JSONObject().put("ok", false)
                        .put("error", "退出标记保存失败，跨重启保护未建立，重启后需重新登录")
                    else -> JSONObject().put("ok", false).put("error", "水电凭证清理未完成")
                })
            })
        } catch (e: Exception) {
            reply(cbId, JSONObject().put("ok", false).put("error", "水电退出启动失败，请重试"))
        }
    }
}
