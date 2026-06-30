# 技术方案

## 架构总览

单个 Cloudflare Worker 同时承担两件事：
- **静态托管**：通过 Workers Static Assets 托管现有所有 HTML/JS/CSS。
- **后端 API**：`/api/*` 路由由 Worker 脚本处理，读写 D1 数据库。

```
浏览器
  ├── GET /            → Static Assets (index.html 等)
  ├── GET /assets/*    → Static Assets (design-system.css, app.js)
  └── /api/*           → Worker fetch handler → D1
```

选 Workers + Static Assets 而非 Pages：当前 CF Token 含 `workers write` / `d1 write`，无 `pages` 权限，此方案权限刚好匹配，且为 CF 现行主推形态。

## 目录结构

```
comm-theory-fun/
├── wrangler.toml            # Worker + assets + D1 绑定
├── src/
│   └── worker.js            # API 路由、鉴权、D1 访问
├── migrations/
│   └── 0001_init.sql        # D1 表结构
├── public/                  # 静态资源根（assets binding 指向此处）
│   ├── index.html ...       # 现有 11 个页面（移动到此）
│   ├── admin.html           # 新增管理后台
│   └── assets/
│       ├── design-system.css
│       └── app.js           # 前端共享层：认证 + 进度同步
└── specs/...
```

将现有 HTML 移动到 `public/`，Worker 的 assets 指向 `public`，API 优先于静态资源匹配。

## 数据模型（D1 / SQLite）

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,   -- PBKDF2: iterations$salt_b64$hash_b64
  role TEXT NOT NULL DEFAULT 'user',  -- 'user' | 'admin'
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  total_done INTEGER NOT NULL DEFAULT 0,
  total_right INTEGER NOT NULL DEFAULT 0,
  progress_json TEXT NOT NULL DEFAULT '{}',  -- 整份 localStorage 业务快照
  banned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_login TEXT
);
```

进度采用「整份快照」：`progress_json` 存前端除会话/用户库外的所有 localStorage 键值。新增进度项无需改后端 schema。等级/经验/做题数额外拆列，供管理后台聚合统计。

## 认证方案

- **密码哈希**：Web Crypto `crypto.subtle` 实现 PBKDF2-HMAC-SHA256，随机 16 字节盐，存为 `iterations$salt$hash`。登录时同盐重算比对。
- **会话 token**：无状态 HMAC 签名 token，格式 `base64url(payload).base64url(hmac)`，payload 含 `{uid, role, exp}`。密钥取自 Worker 环境变量 `AUTH_SECRET`。避免额外 sessions 表。
- **鉴权中间件**：受保护接口校验 `Authorization: Bearer <token>` 签名与过期；管理接口额外校验 `role==='admin'` 且实时查库确认未被封禁。

## API 设计

| 方法 | 路径 | 鉴权 | 说明 |
|------|------|------|------|
| POST | /api/register | 无 | 注册，返回 {token, user} |
| POST | /api/login | 无 | 登录，返回 {token, user}；封禁拒绝 |
| GET  | /api/me | 用户 | 返回 {user, progress} |
| PUT  | /api/progress | 用户 | 上行同步 {progress, level, xp, total_done, total_right} |
| GET  | /api/admin/users | 管理员 | 用户列表 |
| PATCH| /api/admin/users/:id | 管理员 | {banned} 封禁/解封 |
| DELETE | /api/admin/users/:id | 管理员 | 删除用户 |
| GET  | /api/admin/stats | 管理员 | 全站统计概览 |

`user` 对象对外不含 `password_hash`。

## 前端同步层 `assets/app.js`

统一封装，最小化对现有页面的侵入：

- `App.session()` 读 `chuansiji_session = {username, token, role}`。
- 页面加载（有 token 时）：`GET /api/me` → 把 `user` 写回 `chuansiji_users[username]`（供现有 `updateNav` 同步读取显示等级），把 `progress` 各键还原到 localStorage；完成后若页面存在 `updateNav` 则重渲染。
- 上行同步 `syncUp()`：把 localStorage 中除 `chuansiji_session`、`chuansiji_users` 外的所有键打包，连同等级/经验/做题数 `PUT /api/progress`。触发时机：`beforeunload`、`visibilitychange→hidden`、每 20 秒节流一次。
- `App.logout()`：清本地会话与业务进度键。

设计要点：现有内容页的 localStorage **写操作完全不改**，由 app.js 周期性 + 卸载前把整份快照推上云端；现有 `updateNav` 依赖的 `chuansiji_users` 在登录与 `/api/me` 后已被填好，同步读取即可正常显示。各内容页仅需新增一行 `<script src="/assets/app.js"></script>`。

`auth.html` 单独改造：注册/登录由直接读写 localStorage 改为调用 `/api/register`、`/api/login`，成功后写入 `chuansiji_session` 与 `chuansiji_users[username]`。

## Design System

`assets/design-system.css` 定义令牌与组件：
- 令牌：主色 `--c-primary:#0f3460`、强调 `--c-accent:#e94560`、警示橙 `--c-warn:#f5a623`、亮蓝 `--c-info:#4fc3f7`；间距/圆角/阴影/字号阶梯。
- 组件类：`.ds-btn`（primary/outline/danger）、`.ds-card`、`.ds-input`、`.ds-nav`、`.ds-badge`、`.ds-table`。

应用：`auth.html`、`profile.html`、`admin.html` 用新组件重做；内容页 `<head>` 引入该 CSS 提供令牌层，保持既有内联布局不破坏。

## 部署

1. `wrangler d1 create comm-theory-fun-db` 取得 database_id 写入 `wrangler.toml`。
2. `wrangler d1 migrations apply` 建表。
3. `wrangler secret put AUTH_SECRET` 设置签名密钥。
4. 首个管理员：迁移后用一条 seed 或登录后手动 `UPDATE users SET role='admin'`（通过 `wrangler d1 execute`）。
5. `wrangler deploy` 发布；用 `*.workers.dev` 域名线上验证。

## 风险与对策

- **同步竞态**：多标签页同时上行，以「最后写入为准」，可接受（单人学习场景）。
- **快照体积**：localStorage 业务数据为小 JSON，远低于 D1 行限制。
- **首个 admin**：通过 wrangler 直连 D1 提权，不在公网暴露提权接口。
- **assets 与 api 路由冲突**：Worker 先判 `/api/` 前缀走逻辑，其余交给 assets。
