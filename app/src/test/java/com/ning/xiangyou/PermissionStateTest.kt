package com.ning.xiangyou

import org.junit.Assert.assertEquals
import org.junit.Test

/** 权限状态逻辑单测：通知状态机 / 电池豁免 / 开提醒动作。 */
class PermissionStateTest {

    @Test fun notifyBelowAndroid13NotRequired() {
        assertEquals("not_required",
            PermissionLogic.notifyStatus(32, granted = false, askedBefore = false, showRationale = false))
        assertEquals("not_required",
            PermissionLogic.notifyStatus(26, granted = true, askedBefore = true, showRationale = false))
    }

    @Test fun notifyGranted() {
        assertEquals("granted",
            PermissionLogic.notifyStatus(35, granted = true, askedBefore = true, showRationale = false))
    }

    @Test fun notifyFirstAskCanRequest() {
        assertEquals("can_request",
            PermissionLogic.notifyStatus(35, granted = false, askedBefore = false, showRationale = false))
    }

    @Test fun notifyDeniedOnceCanRequestAgain() {
        // 被拒一次后 rationale=true，系统仍允许再弹原生弹窗
        assertEquals("can_request",
            PermissionLogic.notifyStatus(35, granted = false, askedBefore = true, showRationale = true))
    }

    @Test fun notifyPermanentlyDeniedGoesSettings() {
        assertEquals("denied_settings",
            PermissionLogic.notifyStatus(35, granted = false, askedBefore = true, showRationale = false))
    }

    @Test fun batteryStatus() {
        assertEquals("exempt", PermissionLogic.batteryStatus(true))
        assertEquals("restricted", PermissionLogic.batteryStatus(false))
    }

    @Test fun reminderEnableAction() {
        assertEquals("none", PermissionLogic.reminderEnableAction("granted"))
        assertEquals("none", PermissionLogic.reminderEnableAction("not_required"))
        assertEquals("request", PermissionLogic.reminderEnableAction("can_request"))
        assertEquals("guide_settings", PermissionLogic.reminderEnableAction("denied_settings"))
        // 未知状态 fail-safe：引导去设置，不误弹、不误报已授权
        assertEquals("guide_settings", PermissionLogic.reminderEnableAction(""))
    }
}
