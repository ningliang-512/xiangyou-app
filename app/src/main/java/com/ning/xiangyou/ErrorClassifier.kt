package com.ning.xiangyou

import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

/** 原生异常统一分类：界面只显示中文提示+下一步，不暴露英文原文/服务端原文。 */
object ErrorClassifier {
    fun classify(e: Throwable): Pair<String, String> {
        val msg = e.message.orEmpty()
        val cause = generateSequence(e) { it.cause }.toList()
        fun has(cls: Class<*>) = cause.any { cls.isInstance(it) }
        return when {
            has(SocketTimeoutException::class.java) || msg.contains("timeout", true) || msg.contains("timed out", true) ->
                "timeout" to "连接超时，学校系统响应太慢，请稍后再试"
            has(UnknownHostException::class.java) || has(ConnectException::class.java) || has(SSLException::class.java) ->
                "network" to "连不上学校系统，请检查网络后重试"
            msg.contains("密码") || msg.contains("账号") || msg.contains("验证码") || msg.contains("用户名") ->
                "auth" to msg.take(80)
            msg.contains("登录失效") || msg.contains("登录过期") || msg.contains("未登录") || msg.contains("重新登录") ->
                "session" to "登录状态已失效，请重新登录"
            Regex("HTTP ?5\\d\\d|服务器|系统异常|系统繁忙").containsMatchIn(msg) ->
                "server" to "学校系统暂时异常，请稍后再试"
            has(IOException::class.java) ->
                "network" to "网络连接中断，请检查网络后重试"
            msg.any { it in '\u4e00'..'\u9fff' } ->
                "known" to msg.take(120)
            else -> "unknown" to "操作失败，请稍后再试；反复失败请到设置里看诊断信息"
        }
    }
}
