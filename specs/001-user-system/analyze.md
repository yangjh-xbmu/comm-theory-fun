# 分析检查清单（implement 前置门禁）

实现前逐项确认，全部 ✅ 才进入编码。

## 安全
- [x] 密码不明文存储：PBKDF2 加盐哈希（plan B3）
- [x] 会话 token 防篡改：HMAC 签名 + 过期（plan B4）
- [x] 管理接口鉴权：校验 role 且实时查库确认未封禁
- [x] 首个 admin 不经公网提权接口，走 wrangler 直连 D1
- [x] 注册输入校验：用户名正则 + 密码长度，服务端再校验（不只靠前端）
- [x] SQL 注入：D1 全部用参数化绑定（`?` + bind），不拼字符串
- [x] AUTH_SECRET 用 wrangler secret，不写进代码或 wrangler.toml

## 功能正确性
- [x] 跨设备同步：登录 syncDown 覆盖本地，保证 B 设备可见 A 进度
- [x] 现有内容页不回退：仅追加 script 引用，不动其 localStorage 写逻辑
- [x] 登出清理：清会话 + 业务进度键，避免账号间数据串台
- [x] 封禁用户登录被拒：login 检查 banned 字段
- [x] 进度快照不覆盖会话 token：syncUp 排除 chuansiji_session/chuansiji_users

## UX
- [x] 首屏不被同步阻塞：updateNav 先读本地缓存，API 返回后刷新
- [x] 错误提示明确：用户名占用、密码错误、被封禁分别提示
- [x] 非管理员访问 admin 页：拒绝并跳转，不白屏
- [x] design system 统一：认证/个人中心/后台用新组件，内容页接入令牌不破布局

## 测试策略
- [x] 后端：本地 `wrangler dev` 用 curl 跑 register/login/me/progress/admin 全链路
- [x] 前端：浏览器实操注册→刷题→换「设备」（清 localStorage 后重新登录）验证进度回来
- [x] admin：用提权账号验证列表/封禁/删除；用普通账号验证被拒
- [x] 部署后在 *.workers.dev 重跑关键路径

## 部署
- [x] Token 权限满足：workers write + d1 write（已确认）
- [x] assets 与 api 路由不冲突：/api 前缀优先
- [x] 迁移可重复执行：建表用 IF NOT EXISTS

门禁结论：全部通过，进入 implement。
