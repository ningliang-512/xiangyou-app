package com.ning.xiangyou

/**
 * 权限状态判定（纯函数，JVM 单测覆盖）。
 *
 * Manifest 现有 4 项权限（审计见 docs/PERMISSIONS.md）：
 * - INTERNET / ACCESS_NETWORK_STATE / RECEIVE_BOOT_COMPLETED：普通权限，
 *   安装时授予，无运行时弹窗；
 * - POST_NOTIFICATIONS：Android 13+ 危险权限，运行时授权。
 * 自启动 / 后台运行 / 电池优化不是标准 Android 权限，是 ColorOS 等
 * 系统设置项，只能跳系统设置页引导用户手动开，App 内无法直接授予。
 * 提醒用 AlarmManager.setAndAllowWhileIdle / setInexactRepeating
 * （非精确闹钟），不需要 SCHEDULE_EXACT_ALARM，不新增。
 */
object PermissionLogic {

    /** 通知权限状态机：JS 据此决定弹原生授权还是跳系统设置。 */
    fun notifyStatus(
        sdkInt: Int,
        granted: Boolean,
        askedBefore: Boolean,
        showRationale: Boolean
    ): String = when {
        sdkInt < 33 -> "not_required" // Android 12 及以下安装即授予
        granted -> "granted"
        // 从未问过，或被拒一次但系统仍允许再弹（rationale=true）
        !askedBefore || showRationale -> "can_request"
        // 问过且 rationale=false：已永久拒绝（勾了不再询问/多次拒绝），
        // 再 requestPermissions 系统直接静默拒绝，只能跳系统设置
        else -> "denied_settings"
    }

    /** 电池优化豁免状态：true=已豁免（不受 Doze 限制）。 */
    fun batteryStatus(ignoringBatteryOptimizations: Boolean): String =
        if (ignoringBatteryOptimizations) "exempt" else "restricted"

    /**
     * 开启提醒类功能时的动作：
     * none=已授权直接开；request=弹原生授权；guide_settings=已拒绝，
     * 给引导跳系统设置（开关本身仍保存，用户开权限后即生效）。
     */
    fun reminderEnableAction(notifyStatus: String): String = when (notifyStatus) {
        "granted", "not_required" -> "none"
        "can_request" -> "request"
        else -> "guide_settings"
    }
}
