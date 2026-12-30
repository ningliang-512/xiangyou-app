package com.ning.xiangyou

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.os.Handler
import android.os.Looper
import android.os.Process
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
    private val originBrowser: () -> OriginBrowser = { throw IllegalStateException("origin browser not wired") },
    private val reply: (String, JSONObject) -> Unit,
    private val runAsync: (String, () -> JSONObject) -> Unit,
    private val evalJs: (String) -> Unit = {}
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

    /** JS 主题切换同步状态栏图标深浅（浅色深图标/深色浅图标）。 */
    @JavascriptInterface
    fun setThemeDark(dark: Boolean) {
        activity.runOnUiThread { (activity as? MainActivity)?.applySystemBars(dark) }
    }

    /** 当前登录状态（不含任何密码）。 */
    @JavascriptInterface
    fun getState(cbId: String) {
        val version = try {
            activity.packageManager.getPackageInfo(activity.packageName, 0).versionName
        } catch (e: Exception) {
            "?"
        }
        // 风险7 S5：权威快照同次组装（身份/代际/P/U/迁移状态），
        // 下方 jwLogoutPending/persistenceUnconfirmed 与 jwAuth* 字段
        // 同源于这一次快照；jwUser 等辅助展示字段仍为原有读取，
        // 分支判定与期望值不得取 jwUser 或拼接另一次读取。
        val snapshot = store.jwAuthSnapshot()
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
                .put("jwLogoutPending", snapshot.pendingPresent)
                .put("jwGen", CryptoStore.jwState().gen)
                .put("jwOwner", CryptoStore.jwState().owner ?: JSONObject.NULL)
                .put("authVersion", CryptoStore.jwState().version)
                .put("persistenceUnconfirmed", snapshot.persistenceUnconfirmed)
                // S5 一致性快照权威字段（rev8 4.4）：available=false 或
                // jwEpochMigrationFailed=true 或 jwAuthEpoch=null（且非无凭证
                // 情形）时不得授权清理。尾巴1：旧数据在快照读取时迁移，
                // 迁移失败如实返回 migration_failed + epoch=null。
                .put("jwAuthSnapshotAvailable", snapshot.available)
                .put("jwAuthIdentity", snapshot.identity ?: JSONObject.NULL)
                .put("jwAuthEpoch", snapshot.epoch ?: JSONObject.NULL)
                .put("jwAuthNoCredentials", snapshot.noCredentials)
                .put("jwAuthPending", snapshot.pendingPresent)
                .put("jwAuthPersistenceUnconfirmed", snapshot.persistenceUnconfirmed)
                .put("jwEpochMigrationFailed", snapshot.epochMigrationFailed)
                .put("jwAuthMigrationState", snapshot.migrationState)
                .put("sdAuthPending", store.hasSdPending())
                .put("sdPersistenceUnconfirmed", CryptoStore.sdPersistenceUnconfirmed)
                // 水电阻断原因/pending 来源/已存凭证：前端据此明示原因并给一键恢复，
                // 不再静默装未登录（2026-12-28 大退丢失修复）
                .put("sdPendingOrigin", store.sdPendingOrigin())
                .put("sdBlockedReason", store.sdBlockedReason())
                .put("sdHasStoredCredentials", store.sdHasStoredCredentials())
                .put("ywtbUser", store.get("ywtb_user") ?: "")
                .put(
                    "notifyGranted",
                    Build.VERSION.SDK_INT < 33 ||
                        activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                        PackageManager.PERMISSION_GRANTED
                )
                .put("systemDark", (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)
                .put("version", version ?: "?")
        )
    }

    /**
     * 临时诊断读出（2026-12-28 水电大退丢失取证）：只报键存在性/解密成败/
     * pending 来源/未确认文件/prefs 文件/Keystore 密钥创建时间，
     * 绝不返回任何凭证值。正式发版前评估去留。
     */
    @JavascriptInterface
    fun diagInfo(cbId: String) {
        val version = try {
            activity.packageManager.getPackageInfo(activity.packageName, 0).versionName
        } catch (_: Exception) { "?" }
        val now = java.text.SimpleDateFormat("MM-dd HH:mm:ss", java.util.Locale.CHINA)
            .format(java.util.Date())
        val text = buildString {
            appendLine("诊断时间 $now · 版本 $version")
            appendLine("shuidian_user：${store.diagKeyStatus("shuidian_user")}")
            appendLine("shuidian_pass：${store.diagKeyStatus("shuidian_pass")}")
            appendLine("shuidian_openid：${store.diagKeyStatus("shuidian_openid")}")
            appendLine("shuidian_cookies：${store.diagKeyStatus("shuidian_cookies")}")
            appendLine("jiaowu_user：${store.diagKeyStatus("jiaowu_user")}")
            appendLine("jiaowu_cookies：${store.diagKeyStatus("jiaowu_cookies")}")
            appendLine("sd_tx_pending：${if (store.hasSdPending()) "存在" else "不存在"}，来源 ${store.sdPendingOrigin()}")
            appendLine("sdBlockedReason：${store.sdBlockedReason()}")
            appendLine("sdPersistenceUnconfirmed：${CryptoStore.sdPersistenceUnconfirmed}")
            appendLine(store.diagUnconfirmedFiles())
            appendLine(store.diagPrefsFile())
            appendLine("最近保存失败：${CryptoStore.lastSaveFailure ?: "无"}")
            appendLine("提醒排程：${ReminderScheduler.lastStatus ?: "无记录"}")
            append("Keystore 密钥：${store.diagKeystore()}")
        }
        reply(cbId, JSONObject().put("ok", true).put("text", text))
    }

    /**
     * 仪表盘公告原文（地址写死在 AnnouncementClient，JS 不能传 URL）。
     * 拉不到/非 200 时 ok=false，JS 静默不展示、不弹框。
     */
    @JavascriptInterface
    fun fetchAnnouncement(cbId: String) {
        runAsync(cbId) { JSONObject().put("body", AnnouncementClient.fetch()) }
    }

    private fun currentVersionCode(): Int = try {
        @Suppress("DEPRECATION")
        activity.packageManager.getPackageInfo(activity.packageName, 0).versionCode
    } catch (_: Exception) { -1 }

    /** 检查更新：拉 version.json 比对 versionCode，JS 决定弹不弹。 */
    @JavascriptInterface
    fun checkUpdate(cbId: String) {
        runAsync(cbId) {
            UpdateClient.sourceMode = store.get("dev_update_source")?.toIntOrNull() ?: 0
            val info = UpdateClient.fetchInfo()
            JSONObject().put("ok", true)
                .put("hasUpdate", info.versionCode > currentVersionCode())
                .put("versionName", info.versionName).put("versionCode", info.versionCode)
                .put("notes", info.notes)
                .put("canInstall", activity.packageManager.canRequestPackageInstalls())
        }
    }

    /** 下载+校验+拉起系统安装器；进度经 __onUpdateProgress(pct) 推给 JS。 */
    @JavascriptInterface
    fun downloadUpdate(cbId: String) {
        runAsync(cbId) {
            UpdateClient.sourceMode = store.get("dev_update_source")?.toIntOrNull() ?: 0
            val info = UpdateClient.fetchInfo()
            if (info.versionCode <= currentVersionCode())
                return@runAsync JSONObject().put("ok", true).put("hasUpdate", false)
            val file = UpdateClient.download(info, java.io.File(activity.cacheDir, "updates")) { pct ->
                activity.runOnUiThread { evalJs("window.__onUpdateProgress&&__onUpdateProgress($pct)") }
            }
            if (!activity.packageManager.canRequestPackageInstalls()) {
                activity.runOnUiThread {
                    activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.packageName)))
                }
                return@runAsync JSONObject().put("ok", true).put("needInstallPerm", true)
            }
            val uri = Uri.parse("content://com.ning.xiangyou.updatefiles/" + file.name)
            // 0.21.12：安装器包名按系统解析，不写死 com.android.packageinstaller（各厂商不同）
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
            }
            activity.packageManager.queryIntentActivities(installIntent, 0)
                .forEach { activity.grantUriPermission(it.activityInfo.packageName, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            activity.runOnUiThread {
                activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            }
            JSONObject().put("ok", true).put("installing", true)
        }
    }

    /** 意见反馈邮箱（写死原生层，JS 传不了收件人）。 */
    private val feedbackEmail = "serendipity07q@qq.com"

    private fun copyFeedbackEmailToClipboard() {
        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("湘邮助手反馈邮箱", feedbackEmail))
    }

    /** 作者 QQ（写死原生层，与反馈页展示一致）。 */
    private val authorQQ = "3405662508"

    @JavascriptInterface
    fun copyAuthorQQ(cbId: String) {
        activity.runOnUiThread {
            try {
                val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("湘邮助手作者QQ", authorQQ))
                reply(cbId, JSONObject().put("ok", true).put("qq", authorQQ))
            } catch (e: Exception) {
                reply(cbId, JSONObject().put("ok", false).put("error", e.message ?: "复制失败"))
            }
        }
    }

    /** 复制反馈邮箱兜底（无邮件 App / 用户手动发）。 */
    @JavascriptInterface
    fun copyFeedbackEmail(cbId: String) {
        activity.runOnUiThread {
            try {
                copyFeedbackEmailToClipboard()
                reply(cbId, JSONObject().put("ok", true).put("email", feedbackEmail))
            } catch (e: Exception) {
                reply(cbId, JSONObject().put("ok", false).put("error", e.message ?: "复制失败"))
            }
        }
    }

    /**
     * 意见反馈：调系统邮件 App，收件人写死、主题带版本号、正文为用户意见。
     * 无邮件 App 时复制邮箱兜底，ok=false + copied=true 告知 JS。
     */
    @JavascriptInterface
    fun sendFeedback(cbId: String, text: String) {
        val body = text.trim().take(2000)
        if (body.isEmpty()) {
            reply(cbId, JSONObject().put("ok", false).put("error", "意见为空"))
            return
        }
        val version = try {
            activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: "?"
        } catch (e: Exception) { "?" }
        activity.runOnUiThread {
            try {
                val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$feedbackEmail")).apply {
                    putExtra(Intent.EXTRA_SUBJECT, "湘邮助手意见反馈 v$version")
                    putExtra(Intent.EXTRA_TEXT, body + "\n\n—— 湘邮助手 v$version")
                }
                activity.startActivity(intent)
                reply(cbId, JSONObject().put("ok", true))
            } catch (e: Exception) {
                try { copyFeedbackEmailToClipboard() } catch (_: Exception) {}
                reply(cbId, JSONObject().put("ok", false).put("copied", true).put("email", feedbackEmail))
            }
        }
    }

    /** 一键跳转原系统：JS 只传目标枚举，地址写死 OriginBrowser 白名单。 */
    @JavascriptInterface
    fun openOrigin(cbId: String, target: String) {
        val t = OriginBrowser.targetOf(target)
        if (t == null) {
            reply(cbId, JSONObject().put("ok", false).put("error", "未知目标"))
            return
        }
        if (jwWebLogin().isOpen) {
            reply(cbId, JSONObject().put("ok", false).put("error", "网页登录进行中，先完成或取消"))
            return
        }
        originBrowser().open(t)
        reply(cbId, JSONObject().put("ok", true))
    }

    /**
     * 菜鸟驿站（校园版）：地址写死原生白名单，JS 不传 URL。
     * 优先 taobao:// 指定淘宝包名打开小程序页；未装/打不开时 https 浏览器兜底。
     * 地址为去掉个人分享追踪参数的干净链接。
     */
    @JavascriptInterface
    fun openCainiao(cbId: String) {
        activity.runOnUiThread {
            val path = "pages-fast.m.taobao.com/wow/z/uniapp/1100333/last-mile-fe/m-end-school-tab/home" +
                "?x_object_type=miniapp&x_miniapp_id=3000000091151181"
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("taobao://$path")).apply {
                    setPackage("com.taobao.taobao")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
                reply(cbId, JSONObject().put("ok", true).put("via", "taobao"))
            } catch (e: ActivityNotFoundException) {
                openCainiaoWeb(cbId, path)
            } catch (e: Exception) {
                openCainiaoWeb(cbId, path)
            }
        }
    }

    private fun openCainiaoWeb(cbId: String, path: String) {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://$path")).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            })
            reply(cbId, JSONObject().put("ok", true).put("via", "web"))
        } catch (e: Exception) {
            reply(cbId, JSONObject().put("ok", false).put("error", "打不开菜鸟驿站，确认已装淘宝或浏览器"))
        }
    }

    @JavascriptInterface
    fun requestNotifyPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            // 记录问过：与 shouldShowRequestPermissionRationale 一起区分
            // 「从未问过/可再弹」与「永久拒绝只能跳设置」（PermissionLogic）
            store.put(KEY_NOTIFY_ASKED, "1")
            activity.runOnUiThread {
                activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
            }
        }
    }

    /**
     * 权限管理页状态（只读查询，不弹窗、不跳页）：
     * 通知（运行时授权）/ 电池优化豁免（系统设置）/ 开机自启（已声明）。
     * 自启动与后台运行是 ColorOS 系统设置项，无标准 API 可查，
     * JS 只展示说明 + 跳应用详情页。
     */
    @JavascriptInterface
    fun getPermissionState(cbId: String) {
        val granted = Build.VERSION.SDK_INT < 33 ||
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        val asked = store.get(KEY_NOTIFY_ASKED) == "1"
        val rationale = Build.VERSION.SDK_INT >= 33 &&
            activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)
        val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        val exempt = pm.isIgnoringBatteryOptimizations(activity.packageName)
        reply(
            cbId, JSONObject()
                .put("ok", true)
                .put("sdk", Build.VERSION.SDK_INT)
                .put("manufacturer", Build.MANUFACTURER ?: "")
                .put("notifyGranted", granted)
                .put("notifyChannelEnabled", NotifyHelper.channelEnabled(activity))
                .put(
                    "notifyStatus",
                    PermissionLogic.notifyStatus(Build.VERSION.SDK_INT, granted, asked, rationale)
                )
                .put("batteryExempt", exempt)
                .put("batteryStatus", PermissionLogic.batteryStatus(exempt))
                .put("bootDeclared", true)
                .put("dndPolicyGranted", ClassDnd.policyGranted(activity))
                .put("lastBgCheckAt", store.get(KbSync.KEY_LAST_CHECK)?.toLongOrNull() ?: 0L)
        )
    }

    /**
     * 跳系统电池优化页。不声明 REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
     * （不为一个跳转新增权限）：豁免请求弹窗页无此声明会被系统静默
     * 关闭（s2b 实测），故直达电池优化列表页，用户在列表里把本应用
     * 改为不优化；列表页不存在时退应用详情页。
     */
    @JavascriptInterface
    fun openBatterySettings() {
        activity.runOnUiThread {
            val pkg = Uri.parse("package:" + activity.packageName)
            val candidates = listOf(
                Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
            )
            for (intent in candidates) {
                try {
                    activity.startActivity(intent)
                    return@runOnUiThread
                } catch (_: Exception) { /* 试下一个 */ }
            }
        }
    }

    /** 跳应用详情设置页（自启动/后台运行在 ColorOS 里从这里进耗电管理）。 */
    @JavascriptInterface
    fun openAppDetailsSettings() {
        activity.runOnUiThread {
            try {
                activity.startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + activity.packageName)
                    )
                )
            } catch (_: Exception) {}
        }
    }

    /** 上课自动勿扰窗口（JS 算好，原生排闹钟开关系统勿扰）。 */
    @JavascriptInterface
    fun setClassDnd(json: String, enabled: Boolean) {
        ClassDnd.setWindows(activity, json.take(65536), enabled)
    }

    /** 跳系统「勿扰权限」授权页。 */
    @JavascriptInterface
    fun openDndPolicySettings() {
        activity.runOnUiThread {
            try {
                activity.startActivity(
                    Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
                )
            } catch (_: Exception) {
                try {
                    activity.startActivity(Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + activity.packageName)))
                } catch (_: Exception) {}
            }
        }
    }

    /**
     * 课表导出图：JS canvas 生成 PNG base64，原生存相册（MediaStore，
     * Android 10+ 无需存储权限）并拉起系统分享面板。文件名只认安全字符。
     */
    @JavascriptInterface
    fun saveShareImage(cbId: String, base64Png: String, fileName: String) {
        runAsync(cbId) {
            val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_")
                .ifBlank { "xiangyou-kb.png" }
            val bytes = android.util.Base64.decode(base64Png, android.util.Base64.DEFAULT)
            if (bytes.size > 8 * 1024 * 1024) throw Exception("图片太大")
            var saved = false
            var shareUri: Uri? = null
            if (Build.VERSION.SDK_INT >= 29) {
                try {
                    val values = android.content.ContentValues().apply {
                        put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, safeName)
                        put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png")
                        put(android.provider.MediaStore.Images.Media.RELATIVE_PATH,
                            android.os.Environment.DIRECTORY_PICTURES + "/湘邮助手")
                    }
                    val uri = activity.contentResolver.insert(
                        android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                    if (uri != null) {
                        activity.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                        saved = true
                        shareUri = uri
                    }
                } catch (_: Exception) { /* 存相册失败仍走分享 */ }
            }
            if (shareUri == null) {
                val dir = java.io.File(activity.cacheDir, "share").apply { mkdirs() }
                val f = java.io.File(dir, safeName)
                f.writeBytes(bytes)
                shareUri = Uri.parse("content://com.ning.xiangyou.updatefiles/" + safeName)
            }
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                putExtra(Intent.EXTRA_STREAM, shareUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.runOnUiThread {
                try {
                    activity.startActivity(Intent.createChooser(send, "分享课表图"))
                } catch (_: Exception) {}
            }
            JSONObject().put("ok", true).put("saved", saved)
        }
    }

    /** 课程/考试定时提醒列表（JS 算好，原生排闹钟）。 */
    @JavascriptInterface
    fun scheduleReminders(json: String) {
        ReminderScheduler.schedule(activity, json.take(65536))
    }

    /** 打开系统通知设置页（权限被拒后兜底）。 */
    @JavascriptInterface
    fun openNotifySettings() {
        activity.runOnUiThread {
            try {
                val intent = android.content.Intent(
                    android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS
                ).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, activity.packageName)
                activity.startActivity(intent)
            } catch (_: Exception) {}
        }
    }

    /** 发一条系统通知。id 由 JS 侧按事件类型固定，天然防重复堆叠。 */
    @JavascriptInterface
    fun notify(id: Int, title: String, body: String): Boolean {
        if (Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return false
        return NotifyHelper.notify(activity, id, title, body)
    }

    @JavascriptInterface
    fun shuidianLogin(cbId: String, user: String, pass: String, remember: Boolean) =
        doShuidianLogin(cbId, user, pass, remember)

    /**
     * 一键恢复：用本机已存水电账号密码走正常登录事务。
     * 冷启动被 pending/未确认阻断时由用户显式点击触发；新登录 commit
     * 会清 pending 与未确认记录。无已存凭证直接报错，不猜账号。
     */
    @JavascriptInterface
    fun shuidianRecoverLogin(cbId: String) {
        val user = store.get("shuidian_user")
        val pass = store.get("shuidian_pass")
        if (user.isNullOrBlank() || pass.isNullOrBlank()) {
            reply(cbId, JSONObject().put("ok", false)
                .put("error", "本机没有已存的水电账号，请手动登录"))
            return
        }
        doShuidianLogin(cbId, user, pass, remember = true)
    }

    private fun doShuidianLogin(cbId: String, user: String, pass: String, remember: Boolean) {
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
    fun secureSet(key: String, value: String): Boolean {
        // 0.21.12：写入长度上限，防异常大值撑爆加密存储（课表缓存远小于此）
        if (key.length > 128 || value.length > 2_000_000) return false
        return store.put("biz_$key", value)
    }

    @JavascriptInterface
    fun secureDel(key: String): Boolean = store.clear("biz_$key")

    /** 小组件投影数据（JS 算好今日课程后写入，加密存储）。 */
    @JavascriptInterface
    fun setWidgetData(json: String) {
        if (json.length > 200_000) return // 0.21.12：小组件投影长度上限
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
            store.put("lxt_owner", mobile.trim())
            JSONObject().put("ok", true).put("host", lextong.hostValue()).put("owner", mobile.trim())
        }
    }

    @JavascriptInterface
    fun lxtProbe(cbId: String) {
        runAsync(cbId) { JSONObject().put("ok", true).put("balance", lextong.balance()).put("owner", store.get("lxt_owner") ?: "") }
    }

    @JavascriptInterface
    fun lxtLogout(cbId: String) {
        lextong.logout()
        store.clear("lxt_token"); store.clear("lxt_host"); store.clear("lxt_student"); store.clear("lxt_owner")
        reply(cbId, JSONObject().put("ok", true))
    }

    @JavascriptInterface
    fun lxtState(cbId: String) {
        reply(cbId, JSONObject().put("ok", true)
            .put("loggedIn", lextong.tokenValue() != null).put("owner", store.get("lxt_owner") ?: ""))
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
            store.jwLogoutTx({ tx -> jwCleanupTx(tx) }, { result -> finish(result) })
        } catch (e: Exception) {
            finish("submit_failed")
        }
    }

    /**
     * 教务退出磁盘清理 + 内存会话/Cookie 清理（best-effort）。
     * 正常退出、条件清理、恢复条件清理共用同一清理，不另起一套：
     * 磁盘条件清除 COMMITTED 后才清内存会话，被新事务取代时
     * commitClear 返回 SUPERSEDED 且不碰共享客户端。
     */
    private fun jwCleanupTx(tx: AuthTx): TxCommitResult {
        val r = store.clearJwCredentials(tx)
        if (r == TxCommitResult.COMMITTED) {
            CryptoStore.jwSession.runIfCurrent(tx.gen) {
                chaoxing.restore(null, null)
                try { activity.runOnUiThread { clearJwCookies() } } catch (_: Exception) {}
            }
        }
        return r
    }

    /**
     * 条件/恢复条件清理终态的 JS 可见形态（rev8 5.3/5.7.5）：
     * cleared 才 ok=true；其余一律 ok=false 且 result 为机器码
     * （state_changed/state_unknown/busy/native_pending/
     * no_credentials/persistence_unconfirmed/no_longer_pending/
     * cleanup_failed/submit_failed/failed/superseded）。
     * error 同值 result：既有 callNative 以 ok 区分 resolve/reject
     * 并取 error 作异常信息，同值可保证拒绝码不丢失；S6 应读
     * result 判定，任何非 cleared 不得降级无条件 jwLogout。
     */
    private fun conditionalLogoutReply(result: String): JSONObject =
        if (result == "cleared") {
            JSONObject().put("ok", true).put("result", "cleared")
        } else {
            JSONObject().put("ok", false).put("result", result).put("error", result)
        }

    /**
     * 风险7 S5：分支 4 选项 2 条件清理入口（rev8 5.1/5.2）。
     * expectedIdentity/expectedEpoch 必须来自生成确认展示的那次
     * getState 一致性快照（jwAuthIdentity/jwAuthEpoch），JS 原样
     * 传递、调用前不得刷新替换（S6 约束）。本入口只委托 S3
     * 准入：参数检查→互斥→锁内复核→仅匹配写 pending 入队；
     * Bridge 不预检 busy、不写 pending、不降级 jwLogout。
     * 回复恰好一次且只在终态：拒绝类同步终态，匹配类等 FIFO
     * 清理终态，入队成功不提前报 cleared。JS 传 null/空串按
     * state_unknown 拒绝（故参数可空）。
     */
    @JavascriptInterface
    fun jwConditionalLogout(cbId: String, expectedIdentity: String?, expectedEpoch: String?) {
        store.jwConditionalLogout(expectedIdentity, expectedEpoch, { tx -> jwCleanupTx(tx) }) { result ->
            reply(cbId, conditionalLogoutReply(result))
        }
    }

    /**
     * 风险7 S5：分支 1A 恢复条件清理入口（rev8 5.7.1/5.7.3）。
     * 三个期望参数必须来自触发本次 1A 分类的那次一致性快照：
     * expectedNoCredentials=true 当且仅当快照 jwAuthNoCredentials，
     * 此时 expectedIdentity 应为空。只委托 S4 准入（R 表复核、
     * 仅匹配覆盖遗留 pending 入队），拒绝不写 pending、不改写
     * 遗留 pending、不降级 jwLogout，结果集无 native_pending。
     * 回复恰好一次且只在终态，入队成功不提前报 cleared。
     * 缺口（如实）：S4 准入要求 expectedEpoch 非空，rev8 允许的
     * 「无凭证且无代际号、expectedEpoch 为空」组合现返回
     * state_unknown；U 含 S2 独立记录时真实 pending 恢复走 R4
     * persistence_unconfirmed。均不自行改口径，等裁决。
     */
    @JavascriptInterface
    fun jwRecoveryConditionalLogout(
        cbId: String,
        expectedIdentity: String?,
        expectedEpoch: String?,
        expectedNoCredentials: Boolean
    ) {
        store.jwRecoveryConditionalLogout(
            expectedIdentity, expectedEpoch, expectedNoCredentials, { tx -> jwCleanupTx(tx) }
        ) { result ->
            reply(cbId, conditionalLogoutReply(result))
        }
    }

    /**
     * 风险7 S7：U=true 经用户确认的重新启动（rev8 5.8.2/5.8.3）。
     * 只结束当前进程，不调用 jwLogout、不删除凭证、不改写 pending；
     * 重新打开后按磁盘状态重新分类。原生再门控一次：快照 U 非 true
     * 一律拒绝，后台不得自行重启（JS 只在 U 面板两步确认后调用）。
     * 缺口（如实）：U 含 S2 独立记录时该记录跨进程保留，重启后面板
     * 仍会出现、恢复清理仍走 R4，不在此清除记录改口径。
     */
    @JavascriptInterface
    fun jwRestartApp(cbId: String) {
        if (!store.jwAuthSnapshot().persistenceUnconfirmed) {
            reply(cbId, JSONObject().put("ok", false)
                .put("result", "persistence_not_unconfirmed")
                .put("error", "persistence_not_unconfirmed"))
            return
        }
        reply(cbId, JSONObject().put("ok", true).put("result", "restarting"))
        Handler(Looper.getMainLooper()).postDelayed(
            { Process.killProcess(Process.myPid()) }, 300
        )
    }

    /** 操行分：一网通办 SSO + 学工系统取数（隐藏 WebView）。 */
    @JavascriptInterface
    fun conductFetch(cbId: String, user: String, pass: String, remember: Boolean) {
        ConductFetcher(activity, container(), store) { id, json -> reply(id, json) }.fetch(cbId, user.trim(), pass.ifEmpty { if (remember && store.get("ywtb_user")==user.trim()) store.get("ywtb_pass") ?: "" else "" }, remember)
    }

    @JavascriptInterface
    fun hygieneFetch(cbId: String, user: String, pass: String, remember: Boolean) {
        ConductFetcher(activity, container(), store) { id, json -> reply(id, json) }.fetch(cbId, user.trim(), pass.ifEmpty { if (remember && store.get("ywtb_user")==user.trim()) store.get("ywtb_pass") ?: "" else "" }, remember,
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

    private companion object {
        const val KEY_NOTIFY_ASKED = "perm_notify_asked"
        /** 脱敏：6 位以上连续数字（学号/手机号/QQ）与 token/password/cookie 样式值打码。 */
        fun maskDevText(t: String): String = t
            .replace(Regex("(?i)(token|password|passwd|cookie|openid|secret)(\\s*[:=]\\s*)\\S+"), "\$1\$2***")
            .replace(Regex("\\d{6,}"), "***")
    }

    /** 桥接查解锁：settings.devMode 为真才放行开发者接口（JS 门控之外的第二道）。 */
    private fun devUnlocked(): Boolean = try {
        JSONObject(store.get("biz_settings") ?: "{}").optBoolean("devMode", false)
    } catch (_: Exception) { false }

    private fun devGate(cbId: String): Boolean {
        if (devUnlocked()) return true
        reply(cbId, JSONObject().put("ok", false).put("error", "开发者模式未解锁"))
        return false
    }

    // ---------- 开发者模式（0.21.13）：版本号连点解锁+PIN 后才进，JS 侧门控 ----------
    /** 诊断日志尾部（脱敏）：只读 s2_diag 当前文件尾 48KB，长数字串/令牌样式打码。 */
    @JavascriptInterface
    fun devLogTail(cbId: String) {
        if (!devGate(cbId)) return
        runAsync(cbId) {
            val f = java.io.File(activity.filesDir, S2Diag.CURRENT_NAME)
            val raw = if (f.isFile) {
                val len = f.length(); val take = minOf(len, 48L * 1024)
                java.io.RandomAccessFile(f, "r").use { raf ->
                    raf.seek(len - take); val buf = ByteArray(take.toInt()); raf.readFully(buf)
                    String(buf, Charsets.UTF_8)
                }
            } else "（无日志文件）"
            JSONObject().put("ok", true).put("text", maskDevText(raw))
                .put("updateSource", store.get("dev_update_source")?.toIntOrNull() ?: 0)
        }
    }

    /** 切更新源：0=三源比版本，1=GitHub 主源，2=jsDelivr，3=Statically。持久化。 */
    @JavascriptInterface
    fun devSetUpdateSource(cbId: String, mode: Int) {
        if (!devGate(cbId)) return
        val m = if (mode in 0..3) mode else 0
        store.put("dev_update_source", m.toString())
        UpdateClient.sourceMode = m
        reply(cbId, JSONObject().put("ok", true).put("updateSource", m))
    }

    /** 复制脱敏诊断文本到剪贴板（导出用，JS 组装、原生再打码一遍）。 */
    @JavascriptInterface
    fun devCopyText(cbId: String, text: String) {
        if (!devGate(cbId)) return
        try {
            val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("湘邮助手诊断", maskDevText(text.take(200_000))))
            reply(cbId, JSONObject().put("ok", true))
        } catch (e: Exception) {
            reply(cbId, JSONObject().put("ok", false).put("error", e.message ?: "复制失败"))
        }
    }

    /** 环境/后台/小组件状态（只读元数据，无凭证值）。 */
    @JavascriptInterface
    fun devEnv(cbId: String) {
        if (!devGate(cbId)) return
        val pi = try { activity.packageManager.getPackageInfo(activity.packageName, 0) } catch (_: Exception) { null }
        @Suppress("DEPRECATION") val vc = pi?.versionCode ?: -1
        val widgetUpdatedAt = try {
            JSONObject(store.get(TodayWidget.KEY_DATA) ?: "{}").optLong("updatedAt", 0L)
        } catch (_: Exception) { 0L }
        val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager
        reply(cbId, JSONObject().put("ok", true)
            .put("versionName", pi?.versionName ?: "?").put("versionCode", vc)
            .put("sdk", Build.VERSION.SDK_INT).put("model", Build.MODEL ?: "?")
            .put("manufacturer", Build.MANUFACTURER ?: "?")
            .put("dark", (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)
            .put("notifyGranted", Build.VERSION.SDK_INT < 33 ||
                activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            .put("canInstall", activity.packageManager.canRequestPackageInstalls())
            .put("batteryOptimized", pm?.isIgnoringBatteryOptimizations(activity.packageName) == false)
            .put("updateSource", store.get("dev_update_source")?.toIntOrNull() ?: 0)
            .put("bgSyncEnabled", store.get(KbSync.KEY_ENABLED) != "0")
            .put("bgSyncSemester", store.get(KbSync.KEY_SEMESTER) ?: "")
            .put("widgetUpdatedAt", widgetUpdatedAt)
            .put("lastSaveFailure", CryptoStore.lastSaveFailure ?: "")
            .put("reminderStatus", ReminderScheduler.lastStatus ?: ""))
    }
}
