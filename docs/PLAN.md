# 逆向结论与开发计划

2026-12-22 对原「湘邮」1.2.0（com.xiangyou.workbench，Flutter，学生自研非官方）静态逆向。
样本与完整报告在电脑 `D:\projects\xiangyou`（不入库）。

2026-12-23 对照 `0.13.2`（`030dc067b312c9af58908c435ca1be045e3d5c1b`）改了接入状态和水电域名。下面的路径、字段仍是当时的逆向记录；实现状态以本节标注为准。

## 三源接口

### 水电（已实现，不是 0.1.0 待验证）
- 代码中的基址是 `http://hnydsd.189jxt.com:8089`。`hnxyjf` 镜像能登录，余额会 ret=1001，不要再写成现用域名。
- 登录 POST `/wx/api/loginController/login` {userName, userPwd}
  成功 ret="1"/msg="success"，data.id = openid
- 余额优先 POST `/wx/app/api/user/searchBindHouseListForMoney`，只传 wxId。表计余额在 meter 数组。`searchBindHouseList` 只是失败后的尝试，不是主路径。
- 字段仍见 house_no / house_addr / meter_balance / wallet_balance / pay_type
- 独立账号；未绑房间无数据

### 课表 / 考试 / 成绩（已接入超星，不再是「下一版」）
- 学校新教务 `https://hnydzyjsxy.jw.chaoxing.com/admin/login`
- 自研 App 接这个 HTTPS 源，不接老强智 10081/10082
- 登录、课表、考试、成绩、学业进程、校历都已有对应界面和桥接。不是「待逆向」
- 账号是学号，用户在 App 内自己输入

### 操行分与宿舍卫生（已接入，不再排在课表之后）
- 一网通办 `http://ywtb.hnxyjf.com` SSO：隐藏 WebView 内走 `/uis/oauth2/token`，grant_type=password。Basic 客户端凭证放本地 secrets.properties（gitignore），不入库、不写进代码
- 学工 `https://xg.eduzhyx.cn`：操行分走页面上下文里的学工接口（逆向时见到 `/api/flySource-xsgl/dycxRecord/queryDataPage`）。宿舍卫生是同一账号下的另一页，不是未做功能
- 字段记录：score / rewardScore / punishScore / xnxqid
- xg 域有反爬，直连会失败，必须隐藏 WebView 过 SSO 后再取
- 操行分变化提醒：已实现手动刷新时的缓存对比与变化通知；不支持后台轮询和自动检测。

## 顺序
水电、课表、操行分都已接入。后续不是按这条旧顺序重新做三源。A5 阶段 3 已在 2026-12-23 冻结；阶段 4 未授权。
