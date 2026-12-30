package com.ning.xiangyou

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import java.security.MessageDigest

/**
 * 后台课表同步：AlarmManager 非精确周期（间隔由设置 bgSyncHours 决定，默认 3 小时）拉一次教务课表页，
 * 与上次内容指纹比对，有变化弹通知（调课提醒）。零三方依赖，不用 WorkManager。
 * 只查本人账号；会话失效时用保存的账号自动重登一次，触发验证码就停并通知。
 */
object KbSync {
    const val KEY_ENABLED = "kb_bg_enabled"
    const val KEY_SEMESTER = "kb_semester"
    private const val KEY_HASH = "kb_bg_hash"
    const val KEY_LAST_CHECK = "kb_bg_last_check_at"

    /** 记录上次后台检查时间（权限页保活引导展示）。 */
    fun markChecked(context: Context) {
        try { CryptoStore(context).put(KEY_LAST_CHECK, System.currentTimeMillis().toString()) } catch (_: Exception) {}
    }
    private const val CHANNEL_ID = "campus_reminders"
    private const val REQ = 7101

    fun schedule(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = pendingIntent(context)
        am.cancel(pi)
        val store = CryptoStore(context)
        if (store.get(KEY_ENABLED) == "0") return
        val hours = intervalHours(store)
        // 非精确周期：省电，系统可合并唤醒；调课提醒不需要分钟级精确
        am.setInexactRepeating(
            AlarmManager.RTC_WAKEUP,
            System.currentTimeMillis() + AlarmManager.INTERVAL_HOUR,
            AlarmManager.INTERVAL_HOUR * hours,
            pi
        )
    }

    /** 后台刷新频率（小时）：读 JS 设置 biz_settings.bgSyncHours，只认 1/3/6/12/24，其余回 3。 */
    fun intervalHours(store: CryptoStore): Long {
        val raw = store.get("biz_settings") ?: return 3L
        val h = try { org.json.JSONObject(raw).optInt("bgSyncHours", 3) } catch (_: Exception) { 3 }
        return if (h in intArrayOf(1, 3, 6, 12, 24)) h.toLong() else 3L
    }

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, KbSyncReceiver::class.java)
            .setAction("com.ning.xiangyou.KB_SYNC")
        return PendingIntent.getBroadcast(
            context, REQ, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    /** A10：免打扰（设置 biz_settings.dnd，默认开）时段 23:00-07:00 后台通知入队，
     *  与 JS store 同键 biz_notify_pending，回前台由 JS flushPendingNotify 补发；同 id 只留最新。 */
    /** 设置开关（biz_settings）是否允许该类后台通知；缺失默认开。 */
    private fun settingOn(store: CryptoStore, key: String): Boolean {
        val raw = store.get("biz_settings") ?: return true
        return try { org.json.JSONObject(raw).optBoolean(key, true) } catch (_: Exception) { true }
    }

    private fun inDnd(store: CryptoStore): Boolean {
        val raw = store.get("biz_settings") ?: return true
        val dnd = try { org.json.JSONObject(raw).optBoolean("dnd", true) } catch (_: Exception) { true }
        if (!dnd) return false
        val h = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)
        return h >= 23 || h < 7
    }

    private fun queuePending(store: CryptoStore, id: Int, title: String, body: String) {
        val arr = try {
            org.json.JSONArray(store.get("biz_notify_pending") ?: "[]")
        } catch (_: Exception) { org.json.JSONArray() }
        val out = org.json.JSONArray()
        for (i in 0 until arr.length()) {
            val x = arr.optJSONObject(i) ?: continue
            if (x.optInt("id") != id) out.put(x)
        }
        out.put(org.json.JSONObject().put("id", id).put("title", title)
            .put("body", body).put("at", System.currentTimeMillis()))
        val trimmed = org.json.JSONArray()
        for (i in maxOf(0, out.length() - 20) until out.length()) trimmed.put(out.get(i))
        store.put("biz_notify_pending", trimmed.toString())
    }

    fun notify(context: Context, id: Int, title: String, body: String) {
        val store = CryptoStore(context)
        if (inDnd(store)) { queuePending(store, id, title, body); return }
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "校园提醒", NotificationManager.IMPORTANCE_DEFAULT)
        )
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pi = PendingIntent.getActivity(
            context, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val n = Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        nm.notify(id, n)
    }

    /** 课表页指纹：去脚本/样式/标签后只留可见文本，避开页面里的随机 token。 */
    fun fingerprint(html: String): String {
        val text = html
            .replace(Regex("(?is)<script.*?</script>"), " ")
            .replace(Regex("(?is)<style.*?</style>"), " ")
            .replace(Regex("(?s)<[^>]+>"), " ")
            .replace(Regex("&[a-zA-Z#0-9]+;"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(text.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) } + ":" + text.length
    }

    fun runOnce(context: Context) {
        val store = CryptoStore(context)
        if (store.get(KEY_ENABLED) == "0") return
        if (store.hasPending() || CryptoStore.persistenceUnconfirmed || !store.jwRemember()) return
        val user = store.get("jiaowu_user")
        // 网页登录未核验身份不进后台同步（无可信 owner/无密码可重登，0.21.14）
        if (user.isNullOrBlank() || user == "web-unverified") return
        CryptoStore.jwInitFromDisk(user)
        val st0 = CryptoStore.jwState()
        if (st0.owner != user) return
        val semester = store.get(KEY_SEMESTER).orEmpty()
        val path = "/admin//xsd/pkgl/xskb/queryKbForXsd" +
            if (semester.isNotBlank()) "?xnxq=$semester" else ""
        val client = ChaoxingClient()
        client.restore(user, store.get("jiaowu_cookies"))
        var res = client.fetch(path, null)
        if (res.optBoolean("loginPage")) {
            val pass = store.get("jiaowu_pass")
            if (pass.isNullOrBlank()) {
                notifyIfCurrent(context, st0, 2105, "教务登录失效", "后台同步课表失败，打开 App 重新登录后恢复")
                return
            }
            try { client.login(user, pass) } catch (e: Exception) {
                notifyIfCurrent(context, st0, 2105, "教务登录失效", "自动重登失败（可能需要验证码），打开 App 处理")
                return
            }
            res = client.fetch(path, null)
            if (res.optBoolean("loginPage")) {
                notifyIfCurrent(context, st0, 2105, "教务登录失效", "后台同步课表失败，打开 App 重新登录后恢复")
                return
            }
        }
        // HTTP 状态过滤：错误页不进指纹
        if (res.optInt("code") != 200) return
        val html = res.optString("html")
        if (html.isBlank()) return
        clearSessionNotify("jw", store)
        val fp = fingerprint(html)
        val cj = client.cookieJson()
        // 网络返回后重新校验，独立入队写回（cookies + 指纹多记录读改写串行）
        CryptoStore.enqueueJwIfCurrent(st0.gen, st0.owner) {
            val nowSt = CryptoStore.jwState()
            if (nowSt.gen != st0.gen || nowSt.owner != st0.owner || store.get("jiaowu_user") != user) return@enqueueJwIfCurrent
            if (store.hasPending() || CryptoStore.persistenceUnconfirmed || !store.jwRemember()) return@enqueueJwIfCurrent
            store.putJwAuth(mapOf("jiaowu_cookies" to cj))
            if (semester.isBlank() || semester.length > 64) return@enqueueJwIfCurrent
            val read = store.getResult("kb_fp_records")
            if (read.status == CryptoStore.ReadStatus.ERROR) return@enqueueJwIfCurrent
            val records = try {
                org.json.JSONObject(read.value ?: "{}")
            } catch (_: Exception) { return@enqueueJwIfCurrent }
            if (records.optInt("schema", 1) != 1) return@enqueueJwIfCurrent
            val key = user.length.toString() + ":" + user + "|" + semester
            val prev = records.optString(key).ifBlank { null }
            records.put("schema", 1); records.put(key, fp)
            store.put("kb_fp_records", records.toString())
            store.clear(KEY_HASH)  // 旧全局键迁移删除，不继承
            if (prev != null && prev != fp && settingOn(store, "notifyKb")) {
                notify(context, 2104, "课表有变化（可能调课）", "后台同步发现课表更新，打开 App 核对最新安排")
            }
        }
    }

    /** 掉线通知防重复：同一数据源 12 小时内只弹一次，恢复成功清标记。 */
    private const val SESSION_NOTIFY_COOLDOWN_MS = 12L * 60 * 60 * 1000

    private fun notifySessionExpired(context: Context, source: String, id: Int, title: String, body: String) {
        val store = CryptoStore(context)
        if (!settingOn(store, "notifyLogin")) return
        val key = "session_notify_at_" + source
        val last = store.get(key)?.toLongOrNull() ?: 0L
        val nowMs = System.currentTimeMillis()
        if (nowMs - last < SESSION_NOTIFY_COOLDOWN_MS) return
        store.put(key, nowMs.toString())
        notify(context, id, title, body)
    }

    private fun clearSessionNotify(source: String, store: CryptoStore) {
        store.clear("session_notify_at_" + source)
    }

    /**
     * 水电后台会话检测（与教务同一周期）：已保存会话先试取数，
     * 失效则用加密保存的账号自动重登一次（仅记住密码时才有保存值，
     * 不存明文、不新存凭证）；仍失败且属登录类错误才通知重登，
     * 网络类错误静默等下个周期。快照客户端隔离，发布走 gen+owner 校验。
     */
    fun runSdOnce(context: Context) {
        val store = CryptoStore(context)
        if (store.get(KEY_ENABLED) == "0") return
        // 水电侧门控：查 sd pending/未确认（此前误查教务侧，水电事务在途时仍会写回）
        if (store.hasSdPending() || CryptoStore.sdPersistenceUnconfirmed) return
        val user = store.get("shuidian_user")
        val pass = store.get("shuidian_pass")
        if (user.isNullOrBlank() || pass.isNullOrBlank()) return
        CryptoStore.sdInitFromDisk(user)
        val st0 = CryptoStore.sdState()
        if (st0.owner != user) return
        val snap = ShuidianClient()
        snap.restore(store.get("shuidian_openid"), user, store.get("shuidian_cookies"))
        try {
            snap.fetchRooms()
            val oid = snap.openId; val cj = snap.cookieJson()
            CryptoStore.enqueueSdIfCurrent(st0.gen, st0.owner) {
                val nowSt = CryptoStore.sdState()
                if (nowSt.gen != st0.gen || nowSt.owner != st0.owner || store.get("shuidian_user") != user) return@enqueueSdIfCurrent
                if (!store.hasSdPending() && !CryptoStore.sdPersistenceUnconfirmed) {
                    store.putSdAuth(mapOf("shuidian_openid" to oid, "shuidian_cookies" to cj))
                }
            }
            clearSessionNotify("sd", store)
            return
        } catch (_: Exception) {
            // 会话可能已失效，落到自动重登
        }
        try {
            val fresh = ShuidianClient()
            fresh.login(user, pass)
            fresh.fetchRooms()
            val oid = fresh.openId; val cj = fresh.cookieJson()
            val published = CryptoStore.enqueueSdIfCurrent(st0.gen, st0.owner) {
                val nowSt = CryptoStore.sdState()
                if (nowSt.gen != st0.gen || nowSt.owner != st0.owner || store.get("shuidian_user") != user) return@enqueueSdIfCurrent
                if (!store.hasSdPending() && !CryptoStore.sdPersistenceUnconfirmed) {
                    store.putSdAuth(mapOf("shuidian_openid" to oid, "shuidian_cookies" to cj))
                }
            }
            if (published) clearSessionNotify("sd", store)
        } catch (e: Exception) {
            val m = e.message.orEmpty()
            if (Regex("登录|会话|账号|密码|openid|未绑定").containsMatchIn(m)) {
                notifySessionExpired(context, "sd", 2002, "智慧水电登录失效",
                    "自动重登失败，打开 App 重新登录后恢复")
            }
        }
    }

    /**
     * 新成绩后台检测（0.16.0，与课表同一 3 小时周期）：拉成绩页，
     * 可见文本指纹与上次比对，变化且已开启新成绩提醒才弹通知。
     * 首次只建基线不弹；页面不像成绩页（无「成绩」字样/登录页）不更新基线，
     * 避免异步壳页指纹污染。会话失效静默（课表线已负责掉线提醒）。
     */
    fun runGradesOnce(context: Context) {
        val store = CryptoStore(context)
        if (store.get(KEY_ENABLED) == "0") return
        if (store.hasPending() || CryptoStore.persistenceUnconfirmed || !store.jwRemember()) return
        val user = store.get("jiaowu_user")
        // 网页登录未核验身份不进后台同步（无可信 owner/无密码可重登，0.21.14）
        if (user.isNullOrBlank() || user == "web-unverified") return
        CryptoStore.jwInitFromDisk(user)
        val st0 = CryptoStore.jwState()
        if (st0.owner != user) return
        val client = ChaoxingClient()
        client.restore(user, store.get("jiaowu_cookies"))
        var res = client.fetch("/admin//xsd/xsdcjcx/qbcjcx", null)
        if (res.optBoolean("loginPage")) {
            val pass = store.get("jiaowu_pass")
            if (pass.isNullOrBlank()) return
            try { client.login(user, pass) } catch (_: Exception) { return }
            res = client.fetch("/admin//xsd/xsdcjcx/qbcjcx", null)
            if (res.optBoolean("loginPage")) return
        }
        if (res.optInt("code") != 200) return
        val html = res.optString("html")
        if (html.isBlank() || !html.contains("成绩")) return
        val fp = fingerprint(html)
        val cj = client.cookieJson()
        CryptoStore.enqueueJwIfCurrent(st0.gen, st0.owner) {
            val nowSt = CryptoStore.jwState()
            if (nowSt.gen != st0.gen || nowSt.owner != st0.owner || store.get("jiaowu_user") != user) return@enqueueJwIfCurrent
            if (store.hasPending() || CryptoStore.persistenceUnconfirmed || !store.jwRemember()) return@enqueueJwIfCurrent
            store.putJwAuth(mapOf("jiaowu_cookies" to cj))
            val key = "grades_fp_" + user.length + ":" + user
            val prev = store.get(key)
            store.put(key, fp)
            if (prev != null && prev != fp && settingOn(store, "notifyGrade")) {
                notify(context, 2101, "新成绩公布", "后台检测到成绩页有更新，打开 App 成绩栏查看")
            }
        }
    }

    private fun notifyIfCurrent(context: Context, st0: AuthState, id: Int, title: String, body: String) {
        val now = CryptoStore.jwState()
        if (now.gen == st0.gen && now.owner == st0.owner) {
            notifySessionExpired(context, "jw", id, title, body)
        }
    }
}

class KbSyncReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        Thread {
            try {
                KbSync.markChecked(context.applicationContext)
                try { KbSync.runOnce(context.applicationContext) } catch (_: Exception) {}
                try { KbSync.runGradesOnce(context.applicationContext) } catch (_: Exception) {}
                KbSync.runSdOnce(context.applicationContext)
                // 后台同步后刷新小组件（投影日期/更新时间随之重绘）
                try { TodayWidget.refreshAll(context.applicationContext) } catch (_: Exception) {}
            } catch (e: Exception) {
                // 网络失败等静默等下个周期，不打扰
            } finally {
                pending.finish()
            }
        }.start()
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            KbSync.schedule(context.applicationContext)
            ReminderScheduler.rescheduleFromStore(context.applicationContext)
            ClassDnd.rescheduleFromStore(context.applicationContext)
            TodayWidget.refreshAll(context.applicationContext)
        }
    }
}
