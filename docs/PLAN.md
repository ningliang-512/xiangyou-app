# 逆向结论与开发计划

2026-12-22 对原「湘邮」1.2.0（com.xiangyou.workbench，Flutter，学生自研非官方）静态逆向。
样本与完整报告在电脑 `D:\projects\xiangyou`（不入库）。

## 三源接口

### 水电（已接 0.1.0）
- 登录 POST `http://hnydsd.hnxyjf.com:8089/wx/api/loginController/login` {userName, userPwd}
  成功 ret="1"/msg="success"，data.id = openid
- 余额 POST `/wx/app/api/user/searchBindHouseList`
  字段 house_no / house_addr / meter_balance / wallet_balance / pay_type
- 独立账号；未绑微信房间无数据

### 课表（下一版）
- 教务 Web `http://jx.189jxt.com:10081/jsxsd/`（强智）
  课表 `/jsxsd/xskb/xskb_list.do`、成绩 `/jsxsd/kscj/cjcx_list`、考试 `/jsxsd/xsks/xsksap_list`
  登录 `/jsxsd/xk/LoginToXk`（userAccount/userPassword/RANDOMCODE/encoded）
- 移动端 10082/njwhd（/student/curriculum 等）2026-12-22 实测 502，先不用

### 操行分（最后）
- 一网通办 `http://ywtb.hnxyjf.com` SSO：WebView 内 POST `/uis/oauth2/token`
  grant_type=password，Basic 客户端凭证原 App 硬编码——自研版放本地 secrets.properties（gitignore），不入库、不写进代码
- 学工 `https://xg.eduzhyx.cn`：`/api/flySource-xsgl/dycxRecord/queryDataPage`、
  `/api/flySource-base/schoolCalendar/getXnXqSelect`
  字段 score / rewardScore / punishScore / xnxqid
- xg 域有 $_ts 反爬（直连 412），必须隐藏 WebView 过 SSO 后在页面上下文 fetch

## 顺序
水电（验证中）→ 课表 → 操行分。每版装机验收后同步 GitHub。
