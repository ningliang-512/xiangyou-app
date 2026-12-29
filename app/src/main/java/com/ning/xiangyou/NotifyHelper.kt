package com.ning.xiangyou

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

/** 通知通道与发送（P0-5 从 MainActivity 渐进拆出，桥协议不变）。 */
object NotifyHelper {
    const val CHANNEL_ID = "campus_reminders"

    fun createChannel(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "校园提醒", NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = "课前、低余额、登录失效、数据异常提醒" }
        )
    }

    /** 通道是否真能弹出：系统通知总开关开 + 本通道未被用户关闭（importance!=NONE）。 */
    fun channelEnabled(context: Context): Boolean {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (!nm.areNotificationsEnabled()) return false
        val ch = nm.getNotificationChannel(CHANNEL_ID) ?: return true // 未创建时首次发送会建默认通道
        return ch.importance != NotificationManager.IMPORTANCE_NONE
    }

    fun notify(context: Context, id: Int, title: String, body: String): Boolean {
        createChannel(context)
        if (!channelEnabled(context)) return false
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pi = PendingIntent.getActivity(
            context, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
            .notify(id, notification)
        return true
    }
}
