# 权限审计清单

审计对象：`app/src/main/AndroidManifest.xml`（2026-12-30，0.21.8）。
结论：共 7 项声明权限，1 项运行时授权（通知）；其余为普通权限或系统设置授权。

## Manifest 声明权限

| 权限 | 类型 | 用途（代码位置） | 运行时授权 |
|---|---|---|---|
| `INTERNET` | 普通 | 教务/水电/操行分/乐校通/公告网络请求（各 Client、AnnouncementClient） | 否，安装时授予 |
| `ACCESS_NETWORK_STATE` | 普通 | 网络恢复回调自动同步（MainActivity.registerNetworkCallback，ConnectivityManager） | 否，安装时授予 |
| `POST_NOTIFICATIONS` | 危险（Android 13+） | 课程/考试/调课/低余额等提醒通知（NotifyHelper、ReminderReceiver、KbSync.notify） | 是，未授权或通知通道被关时不发系统通知、只进消息记录；权限页如实显示通道状态（0.21.8） |
| `RECEIVE_BOOT_COMPLETED` | 普通 | 开机/升级后重排提醒与后台同步（BootReceiver → ReminderScheduler.rescheduleFromStore、KbSync.schedule） | 否，安装时授予 |
| `REQUEST_INSTALL_PACKAGES` | 特殊（系统设置授权） | 应用内更新下载校验后拉起系统安装器（Bridge.canInstall / installApk） | 否，未授权时引导去系统设置开启「安装未知应用」 |
| `ACCESS_NOTIFICATION_POLICY` | 特殊（系统设置授权） | 上课自动勿扰（ClassDnd，默认关，只恢复自己开的勿扰） | 否，需用户在系统「勿扰权限」页授权 |
| `VIBRATE` | 普通 | 点按/长按轻震反馈（设置可关） | 否，安装时授予 |

## 不是标准权限的系统设置项（ColorOS 等）

以下没有 Android 标准权限可声明、也没有运行时弹窗，只能引导用户在系统设置里手动开；
App 内只能查状态（电池优化）或跳设置页（自启动/后台），不能直接授予：

| 项目 | 影响 | App 内处理 |
|---|---|---|
| 电池优化豁免 | 未豁免时 Doze 可能延迟后台同步与提醒 | `PowerManager.isIgnoringBatteryOptimizations` 查状态；点击跳系统电池优化列表页（不声明 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`；s2b 实测无此声明时豁免请求弹窗页被系统静默关闭，故直达列表页，列表页不存在时退应用详情页） |
| 自启动 | ColorOS 关自启动时开机广播可能不送达，提醒/同步不恢复 | 无标准 API 可查；跳应用详情页，页面内写明 ColorOS 路径（应用详情 → 耗电管理 → 允许自启动；或手机管家 → 权限隐私 → 自启动管理） |
| 后台运行 | ColorOS 耗电管理限制后台活动时，约 3 小时一次的课表同步可能被杀 | 同上，应用详情 → 耗电管理 → 允许后台活动 |

## 明确不新增

- `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM`：提醒用 `AlarmManager.setAndAllowWhileIdle`、后台同步用 `setInexactRepeating`，均为非精确闹钟，省电模式下可能延迟几分钟，够用，不需要精确闹钟权限。
- `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`：只为跳豁免请求弹窗，不值得新增声明；用系统电池优化列表页跳转替代（s2b 实测）。
- 定位/通讯录/存储/相机等：功能不需要，一律不声明。

## 授权时机

- 首次开启任一提醒类开关（课程/考试/低余额/调课/新成绩/考试变更/登录失效/数据异常/后台同步）且通知未授权：弹原生授权弹窗。
- 已永久拒绝（问过且系统不再弹）：不再硬弹，给引导跳系统通知设置页；开关本身照常保存，开权限后即生效。
- 设置 → 功能 → 权限管理：集中查看通知/电池优化状态与自启动、开机、网络说明，状态回前台自动刷新。
