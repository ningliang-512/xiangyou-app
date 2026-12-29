package com.ning.xiangyou

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONArray

/**
 * 上课自动勿扰（0.16.0）：JS 按课表+节次时间算好未来 14 天上课窗口，
 * 原生层在窗口开始时开系统勿扰（INTERRUPTION_FILTER_PRIORITY，
 * 闹钟/重要通知仍可响），结束时恢复到开启前的状态。
 * 只恢复自己开的：用户手动开的勿扰不碰（开启前已是勿扰则不记录、不恢复）。
 * 需用户在系统「勿扰权限」页授权（ACCESS_NOTIFICATION_POLICY）。
 */
object ClassDnd {
    private const val KEY_WINDOWS = "biz_class_dnd_windows"
    private const val KEY_ENABLED = "biz_class_dnd_enabled"
    private const val KEY_PREV_FILTER = "biz_class_dnd_prev_filter"
    private const val MAX = 64
    private const val REQ_BASE = 7200

    fun policyGranted(context: Context): Boolean {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return nm.isNotificationPolicyAccessGranted
    }

    fun setWindows(context: Context, json: String, enabled: Boolean) {
        val store = CryptoStore(context)
        cancelAll(context, store.get(KEY_WINDOWS))
        store.put(KEY_ENABLED, if (enabled) "1" else "0")
        if (!enabled) {
            restoreIfOurs(context, store)
            store.clear(KEY_WINDOWS)
            return
        }
        val arr = try { JSONArray(json) } catch (_: Exception) { JSONArray() }
        val now = System.currentTimeMillis()
        val kept = JSONArray()
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        var idx = 0
        for (i in 0 until arr.length()) {
            if (idx >= MAX) break
            val o = arr.optJSONObject(i) ?: continue
            val start = o.optLong("start")
            val end = o.optLong("end")
            if (end <= now || end <= start) continue
            try {
                if (start <= now) applyOn(context, store)
                else am.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP, start,
                    pendingIntent(context, REQ_BASE + idx * 2, true)
                )
                am.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP, end,
                    pendingIntent(context, REQ_BASE + idx * 2 + 1, false)
                )
            } catch (e: Exception) {
                ReminderScheduler.lastStatus = "勿扰排程失败 ${e.javaClass.simpleName}@${System.currentTimeMillis()}"
                continue
            }
            kept.put(o)
            idx++
            store.put(KEY_WINDOWS, kept.toString())
        }
        store.put(KEY_WINDOWS, kept.toString())
    }

    fun rescheduleFromStore(context: Context) {
        val store = CryptoStore(context)
        if (store.get(KEY_ENABLED) != "1") return
        val raw = store.get(KEY_WINDOWS) ?: return
        setWindows(context, raw, true)
    }

    private fun cancelAll(context: Context, raw: String?) {
        if (raw.isNullOrBlank()) return
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val arr = try { JSONArray(raw) } catch (_: Exception) { return }
        for (i in 0 until arr.length()) {
            am.cancel(pendingIntent(context, REQ_BASE + i * 2, true))
            am.cancel(pendingIntent(context, REQ_BASE + i * 2 + 1, false))
        }
    }

    private fun pendingIntent(context: Context, req: Int, on: Boolean): PendingIntent {
        val intent = Intent(context, ClassDndReceiver::class.java)
            .setAction("com.ning.xiangyou.CLASS_DND")
            .putExtra("on", on)
        return PendingIntent.getBroadcast(
            context, req, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun applyOn(context: Context, store: CryptoStore = CryptoStore(context)) {
        if (store.get(KEY_ENABLED) != "1") return
        if (!policyGranted(context)) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val cur = nm.currentInterruptionFilter
        if (cur != NotificationManager.INTERRUPTION_FILTER_ALL) return // 用户已开勿扰，不碰
        store.put(KEY_PREV_FILTER, cur.toString())
        try {
            nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY)
        } catch (_: Exception) {
            store.clear(KEY_PREV_FILTER)
        }
    }

    fun applyOff(context: Context, store: CryptoStore = CryptoStore(context)) {
        restoreIfOurs(context, store)
    }

    private fun restoreIfOurs(context: Context, store: CryptoStore) {
        val prev = store.get(KEY_PREV_FILTER)?.toIntOrNull() ?: return
        store.clear(KEY_PREV_FILTER)
        if (!policyGranted(context)) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // 只在当前仍是我们开的优先勿扰时恢复，用户中途改过就不覆盖
        if (nm.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_PRIORITY) return
        try { nm.setInterruptionFilter(prev) } catch (_: Exception) {}
    }
}

class ClassDndReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val ctx = context.applicationContext
        if (intent.getBooleanExtra("on", false)) ClassDnd.applyOn(ctx)
        else ClassDnd.applyOff(ctx)
    }
}
