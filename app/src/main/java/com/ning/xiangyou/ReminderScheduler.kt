package com.ning.xiangyou

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONArray

/**
 * 课程/考试定时提醒：JS 按缓存课表+考试+节次时间算好未来 14 天的提醒列表，
 * 原生层用 AlarmManager.setAndAllowWhileIdle 逐条排（非精确闹钟，不需要
 * SCHEDULE_EXACT_ALARM 权限，省电模式下系统可能延迟几分钟）。
 * 列表存加密层，重启后 BootReceiver 重排未过期条目。
 */
object ReminderScheduler {
    private const val KEY = "biz_reminders"
    private const val MAX = 64
    @Volatile var lastStatus: String? = null

    fun schedule(context: Context, json: String) {
        val store = CryptoStore(context)
        cancelAll(context, store.get(KEY))
        val arr = try { JSONArray(json) } catch (_: Exception) { JSONArray() }
        val now = System.currentTimeMillis()
        val kept = JSONArray()
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        var count = 0
        for (i in 0 until arr.length()) {
            if (count >= MAX) break
            val o = arr.optJSONObject(i) ?: continue
            val at = o.optLong("at")
            val id = o.optInt("id")
            if (at <= now || id == 0) continue
            val title = o.optString("title").take(80)
            val body = o.optString("body").take(300)
            if (title.isBlank()) continue
            try {
                am.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP, at,
                    pendingIntent(context, id, title, body)
                )
            } catch (e: Exception) {
                lastStatus = "失败 id=$id ${e.javaClass.simpleName}@${System.currentTimeMillis()}"
                continue
            }
            kept.put(o)
            count++
        }
        // 0.21.9：清单只在循环后写一次（原逐条 put=逐条加密+commit+fsync，
        // 中途被杀还会留半份清单，重启只恢复一部分闹钟）。
        val saved = store.put(KEY, kept.toString())
        lastStatus = if (saved) "成功 $count 条@${System.currentTimeMillis()}"
            else "清单保存失败 $count 条@${System.currentTimeMillis()}"
    }

    fun rescheduleFromStore(context: Context) {
        val raw = CryptoStore(context).get(KEY) ?: return
        schedule(context, raw)
    }

    private fun cancelAll(context: Context, raw: String?) {
        if (raw.isNullOrBlank()) return
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val arr = try { JSONArray(raw) } catch (_: Exception) { return }
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.optInt("id")
            if (id != 0) am.cancel(pendingIntent(context, id, "", ""))
        }
    }

    private fun pendingIntent(context: Context, id: Int, title: String, body: String): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java)
            .setAction("com.ning.xiangyou.REMINDER")
            .putExtra("id", id).putExtra("title", title).putExtra("body", body)
        return PendingIntent.getBroadcast(
            context, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val id = intent.getIntExtra("id", 2990)
        val title = intent.getStringExtra("title").orEmpty()
        val body = intent.getStringExtra("body").orEmpty()
        if (title.isBlank()) return
        NotifyHelper.createChannel(context)
        NotifyHelper.notify(context, id, title, body)
    }
}
