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
 * 后台课表同步：AlarmManager 非精确周期（约 3 小时）拉一次教务课表页，
 * 与上次内容指纹比对，有变化弹通知（调课提醒）。零三方依赖，不用 WorkManager。
 * 只查本人账号；会话失效时用保存的账号自动重登一次，触发验证码就停并通知。
 */
object KbSync {
    const val KEY_ENABLED = "kb_bg_enabled"
    const val KEY_SEMESTER = "kb_semester"
    private const val KEY_HASH = "kb_bg_hash"
    private const val CHANNEL_ID = "campus_reminders"
    private const val REQ = 7101

    fun schedule(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = pendingIntent(context)
        am.cancel(pi)
        val store = CryptoStore(context)
        if (store.get(KEY_ENABLED) == "0") return
        // 非精确周期：省电，系统可合并唤醒；调课提醒不需要分钟级精确
        am.setInexactRepeating(
            AlarmManager.RTC_WAKEUP,
            System.currentTimeMillis() + AlarmManager.INTERVAL_HOUR,
            AlarmManager.INTERVAL_HOUR * 3,
            pi
        )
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
        if (user.isNullOrBlank()) return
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
        val fp = fingerprint(html)
        val cj = client.cookieJson()
        // 网络返回后重新校验，独立入队写回（cookies + 指纹多记录读改写串行）
        CryptoStore.enqueueJwIfCurrent(st0.gen, st0.owner) {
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

    private fun notifyIfCurrent(context: Context, st0: AuthState, id: Int, title: String, body: String) {
        if (!settingOn(CryptoStore(context), "notifyLogin")) return
        val now = CryptoStore.jwState()
        if (now.gen == st0.gen && now.owner == st0.owner) notify(context, id, title, body)
    }
}

class KbSyncReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        Thread {
            try {
                KbSync.runOnce(context.applicationContext)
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
        }
    }
}
