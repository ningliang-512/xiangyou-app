package com.ning.xiangyou

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** 桌面小组件：今日课程。数据由 JS 投影写入加密存储，事件触发刷新，不轮询取数。 */
class TodayWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { updateOne(context, manager, it) }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        // 过零点/改系统时间立即按新日期刷新，不等 30 分钟周期
        if (intent.action == Intent.ACTION_DATE_CHANGED ||
            intent.action == Intent.ACTION_TIME_CHANGED ||
            intent.action == Intent.ACTION_TIMEZONE_CHANGED
        ) refreshAll(context)
    }

    companion object {
        const val KEY_DATA = "widget_today"

        fun refreshAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, TodayWidget::class.java))
            ids.forEach { updateOne(context, manager, it) }
        }

        private fun footerWithUpdated(footer: String, json: JSONObject): String {
            val at = json.optLong("updatedAt", 0L)
            if (at <= 0L) return footer
            val t = SimpleDateFormat("HH:mm", Locale.US).format(Date(at))
            return (if (footer.isBlank()) "" else footer + " · ") + "更新于 " + t
        }

        private fun updateOne(context: Context, manager: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget_today)
            // 0.21.12：小组件跟随深色（程序设色，不只靠 values-night，桌面启动器未必套用）
            val night = (context.resources.configuration.uiMode and
                android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
                android.content.res.Configuration.UI_MODE_NIGHT_YES
            views.setInt(R.id.widget_root, "setBackgroundColor",
                if (night) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
            views.setTextColor(R.id.widget_title,
                if (night) android.graphics.Color.WHITE else android.graphics.Color.BLACK)
            views.setTextColor(R.id.widget_body,
                if (night) 0xFFCCCCCC.toInt() else 0xFF555555.toInt())
            views.setTextColor(R.id.widget_footer,
                if (night) 0xFF999999.toInt() else 0xFF888888.toInt())
            val raw = CryptoStore(context).get(KEY_DATA)
            var shown = false
            if (!raw.isNullOrBlank()) {
                try {
                    val json = JSONObject(raw)
                    val todayKey = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
                    val days = json.optJSONObject("days")
                    val day = days?.optJSONObject(todayKey)
                    when {
                        day != null -> {
                            views.setTextViewText(R.id.widget_title, day.optString("title", "今日课程"))
                            views.setTextViewText(R.id.widget_body, day.optString("body", ""))
                            views.setTextViewText(R.id.widget_footer, footerWithUpdated(day.optString("footer", ""), json))
                            shown = true
                        }
                        days != null -> {
                            // 预存 7 天已过期：宁可提示打开 App，也不显示昨天的课
                            views.setTextViewText(R.id.widget_title, "今日课程")
                            views.setTextViewText(R.id.widget_body, "打开湘邮助手刷新今日课程")
                            views.setTextViewText(R.id.widget_footer, "")
                            shown = true
                        }
                        json.optString("date") == todayKey -> {
                            // 单日投影只认当天日期，过期不显示昨天的课
                            views.setTextViewText(R.id.widget_title, json.optString("title", "湘邮助手"))
                            views.setTextViewText(R.id.widget_body, json.optString("body", ""))
                            views.setTextViewText(R.id.widget_footer, footerWithUpdated(json.optString("footer", ""), json))
                            shown = true
                        }
                        else -> {
                            views.setTextViewText(R.id.widget_title, "今日课程")
                            views.setTextViewText(R.id.widget_body, "打开湘邮助手刷新今日课程")
                            views.setTextViewText(R.id.widget_footer, "")
                            shown = true
                        }
                    }
                } catch (e: Exception) {
                    // 数据损坏保留占位文案
                }
            }
            if (!shown) {
                views.setTextViewText(R.id.widget_title, "今日课程")
                views.setTextViewText(R.id.widget_body, "打开湘邮助手同步课表")
                views.setTextViewText(R.id.widget_footer, "")
            }
            val intent = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val pi = PendingIntent.getActivity(
                context, 7201, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_title, pi)
            views.setOnClickPendingIntent(R.id.widget_body, pi)
            views.setOnClickPendingIntent(R.id.widget_footer, pi)
            manager.updateAppWidget(id, views)
        }
    }
}
