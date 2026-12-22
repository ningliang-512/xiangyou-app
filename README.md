# 湘邮助手（xiangyou-app）

ning 自用的校园查询 App：查课表、查水电费、查德育操行分。
Kotlin 原生壳 + WebView/JS 界面，零三方依赖，账号密码只加密存在手机本机（Android Keystore）。

## 数据源

| 功能 | 系统 | 状态 |
|---|---|---|
| 水电余额 | 智慧水电 hnydsd.hnxyjf.com:8089（独立账号） | 0.2.0：登录/余额/缓存兜底/历史/低余额与异常提醒，待真机登录验证 |
| 课表/考试/成绩 | 超星新教务 hnydzyjsxy.jw.chaoxing.com（学号登录，RSA 加密） | 0.3.0：周课表/考试安排/成绩 + 数据质量状态/空数据防护/新成绩与考试变更提醒，待真机登录验证 |
| 德育操行分 | 一网通办 SSO → 学工 xg.eduzhyx.cn | 课表之后（需隐藏 WebView 过反爬） |

接口来自对原「湘邮」App（com.xiangyou.workbench，学生自研 Flutter 应用）的静态逆向，
细节见 docs/PLAN.md。仅查本人账号数据，不做签到/刷课/绕权限。

## 构建

主工程在 WSL `~/projects/xiangyou-app`（JDK 21 + Android SDK 35）：

```bash
ANDROID_HOME=~/Android/Sdk JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 ./gradlew assembleDebug
```

APK 输出 `app/build/outputs/apk/debug/app-debug.apk`，经 Windows adb 装机。
