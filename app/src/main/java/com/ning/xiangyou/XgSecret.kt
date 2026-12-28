package com.ning.xiangyou

import android.util.Base64

/**
 * 操行分 OAuth 客户端凭证的运行时重组（2026-12-28 混淆拆分）。
 * 构建期已切 4 段、逐段倒序+XOR+Base64 存入 BuildConfig XG_A..D，
 * 明文不出现在 dex 字符串表里；只在发 token 请求那一刻重组。
 * 这是混淆不是加密：懂逆向的人仍可还原，作用是挡住 strings 一把梭。
 */
object XgSecret {
    private val MASK = intArrayOf(0x3F, 0xA7, 0x19, 0xC4, 0x5E, 0x82, 0xD1, 0x6B)

    fun basic(): String {
        val parts = listOf(BuildConfig.XG_A, BuildConfig.XG_B, BuildConfig.XG_C, BuildConfig.XG_D)
        if (parts.all { it.isBlank() }) return ""
        val sb = StringBuilder()
        var offset = 0
        for (part in parts) {
            if (part.isBlank()) continue
            val bytes = Base64.decode(part, Base64.DEFAULT)
            for (i in bytes.indices) {
                bytes[i] = (bytes[i].toInt() xor MASK[(offset + i) % MASK.size]).toByte()
            }
            val seg = String(bytes, Charsets.UTF_8).reversed()
            sb.append(seg)
            offset += seg.length
        }
        return sb.toString()
    }
}
