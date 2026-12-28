package com.ning.xiangyou

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import org.json.JSONObject

/** 桌面小组件：今日课程。数据由 JS 投影写入加密存储，事件触发刷新，不轮询取数。 */
class TodayWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { updateOne(context, manager, it) }
    }

    companion object {
        const val KEY_DATA = "widget_today"

        fun refreshAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, TodayWidget::class.java))
            ids.forEach { updateOne(context, manager, it) }
        }

        private fun updateOne(context: Context, manager: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget_today)
            val raw = CryptoStore(context).get(KEY_DATA)
            if (!raw.isNullOrBlank()) {
                try {
                    val json = JSONObject(raw)
                    views.setTextViewText(R.id.widget_title, json.optString("title", "湘邮助手"))
                    views.setTextViewText(R.id.widget_body, json.optString("body", ""))
                    views.setTextViewText(R.id.widget_footer, json.optString("footer", ""))
                } catch (e: Exception) {
                    // 数据损坏保留占位文案
                }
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
