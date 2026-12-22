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

### 课表/考试/成绩（下一版，数据源已变更）
- 2026-12-22 学校启用新教务系统（超星）`https://hnydzyjsxy.jw.chaoxing.com/admin/login`
  本学期考试/成绩在新系统，下学期全部业务切新系统；实测新系统已有本学期课表真实数据
  （主修课表/我的课表、考试查询、全部/最高成绩查询、学业进程、校历）
- 自研 App 直接接新系统（HTTPS），不再接老强智 10081/10082，避免验证码与下学期迁移
- 待逆向：新系统登录流程与课表/考试/成绩接口（账号=学号，用户在 App 内自输）

### 操行分（最后）
- 一网通办 `http://ywtb.hnxyjf.com` SSO：WebView 内 POST `/uis/oauth2/token`
  grant_type=password，Basic 客户端凭证原 App 硬编码——自研版放本地 secrets.properties（gitignore），不入库、不写进代码
- 学工 `https://xg.eduzhyx.cn`：`/api/flySource-xsgl/dycxRecord/queryDataPage`、
  `/api/flySource-base/schoolCalendar/getXnXqSelect`
  字段 score / rewardScore / punishScore / xnxqid
- xg 域有 $_ts 反爬（直连 412），必须隐藏 WebView 过 SSO 后在页面上下文 fetch

## 顺序
水电（验证中）→ 课表 → 操行分。每版装机验收后同步 GitHub。
