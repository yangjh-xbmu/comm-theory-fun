# 实现任务清单

## 阶段 A：项目骨架与数据库
- [ ] A1 将现有 11 个 HTML 移动到 `public/`
- [ ] A2 编写 `migrations/0001_init.sql`（users 表）
- [ ] A3 编写 `wrangler.toml`（main、assets binding、d1 binding、compatibility_date）
- [ ] A4 `package.json`（wrangler devDependency、scripts）

## 阶段 B：后端 Worker
- [ ] B1 `src/worker.js` 路由骨架：`/api/*` 分发，其余交 assets（env.ASSETS.fetch）
- [ ] B2 工具：JSON 响应、CORS/同源、错误处理
- [ ] B3 密码哈希：PBKDF2 hash/verify（Web Crypto）
- [ ] B4 token：HMAC 签发与校验，鉴权中间件（user / admin）
- [ ] B5 POST /api/register
- [ ] B6 POST /api/login（含封禁拦截、last_login 更新）
- [ ] B7 GET /api/me
- [ ] B8 PUT /api/progress
- [ ] B9 admin：GET users / PATCH ban / DELETE / GET stats

## 阶段 C：前端同步层与设计系统
- [ ] C1 `public/assets/design-system.css`：令牌 + 组件
- [ ] C2 `public/assets/app.js`：session、syncDown(/api/me)、syncUp(/api/progress)、logout、节流与卸载同步
- [ ] C3 改造 `auth.html`：注册/登录走 API，应用 design system
- [ ] C4 改造 `profile.html`：数据来源云端，应用 design system
- [ ] C5 新增 `admin.html`：用户列表/封禁/删除/统计，应用 design system
- [ ] C6 各内容页注入 `<script src="/assets/app.js">` 与 design-system.css 链接（index、communication、china-news、foreign-news、cross-culture、exercise、real-exam、essay、game）

## 阶段 D：部署与验证
- [ ] D1 `wrangler d1 create` 并回填 database_id
- [ ] D2 `wrangler d1 migrations apply`（本地 + 远端）
- [ ] D3 `wrangler secret put AUTH_SECRET`
- [ ] D4 `wrangler deploy`
- [ ] D5 提权首个 admin（wrangler d1 execute UPDATE）
- [ ] D6 端到端验证：注册→退出→登录→进度跨设备→admin 列表/封禁/删除→封禁用户登录被拒

## 阶段 E：交付
- [ ] E1 commit
- [ ] E2 push + PR（需 GitHub 认证）

## 依赖关系
A → B → C → D → E。C2 依赖 B7/B8；C5 依赖 B9；D6 依赖全部实现完成。
