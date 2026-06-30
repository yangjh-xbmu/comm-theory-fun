// 传思记 后端：注册/登录/进度同步/管理后台。静态资源交给 ASSETS binding。
const TOKEN_TTL = 30 * 864e5; // 30 天

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url);
      } catch (e) {
        return json({ error: e.message || '服务器错误' }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },
};

async function handleApi(request, env, url) {
  const p = url.pathname;
  const m = request.method;
  if (p === '/api/register' && m === 'POST') return register(request, env);
  if (p === '/api/login' && m === 'POST') return login(request, env);
  if (p === '/api/me' && m === 'GET') return me(request, env);
  if (p === '/api/progress' && m === 'PUT') return saveProgress(request, env);
  if (p === '/api/admin/users' && m === 'GET') return adminUsers(request, env);
  if (p === '/api/admin/stats' && m === 'GET') return adminStats(request, env);
  const um = p.match(/^\/api\/admin\/users\/(\d+)$/);
  if (um) {
    if (m === 'PATCH') return adminPatchUser(request, env, um[1]);
    if (m === 'DELETE') return adminDeleteUser(request, env, um[1]);
  }
  return json({ error: '接口不存在' }, 404);
}

// ---------- 业务处理 ----------

async function register(request, env) {
  const { username, password } = await request.json().catch(() => ({}));
  if (!username || !password) return json({ error: '请填写用户名和密码' }, 400);
  if (!/^[a-zA-Z0-9_一-龥]{2,16}$/.test(username))
    return json({ error: '用户名需2-16位（字母/数字/中文/下划线）' }, 400);
  if (String(password).length < 6) return json({ error: '密码至少6位' }, 400);

  const exist = await env.DB.prepare('SELECT id FROM users WHERE username=?').bind(username).first();
  if (exist) return json({ error: '用户名已存在' }, 409);

  const hash = await hashPassword(password);
  const now = new Date().toISOString();
  const res = await env.DB
    .prepare('INSERT INTO users (username,password_hash,role,created_at,last_login) VALUES (?,?,?,?,?)')
    .bind(username, hash, 'user', now, now)
    .run();
  const uid = res.meta.last_row_id;
  const user = {
    id: uid, username, role: 'user', level: 1, xp: 0,
    total_done: 0, total_right: 0, banned: 0, created_at: now, last_login: now,
  };
  const token = await signToken({ uid, username, role: 'user', exp: Date.now() + TOKEN_TTL }, secret(env));
  return json({ token, user });
}

async function login(request, env) {
  const { username, password } = await request.json().catch(() => ({}));
  if (!username || !password) return json({ error: '请填写用户名和密码' }, 400);
  const row = await env.DB.prepare('SELECT * FROM users WHERE username=?').bind(username).first();
  if (!row) return json({ error: '用户不存在，请先注册' }, 404);
  if (row.banned) return json({ error: '账号已被封禁' }, 403);
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) return json({ error: '密码错误' }, 401);
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE users SET last_login=? WHERE id=?').bind(now, row.id).run();
  const token = await signToken({ uid: row.id, username: row.username, role: row.role, exp: Date.now() + TOKEN_TTL }, secret(env));
  return json({ token, user: publicUser({ ...row, last_login: now }) });
}

async function me(request, env) {
  const auth = await requireAuth(request, env);
  if (!auth) return json({ error: '未登录' }, 401);
  const row = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(auth.uid).first();
  if (!row) return json({ error: '用户不存在' }, 404);
  if (row.banned) return json({ error: '账号已被封禁' }, 403);
  let progress = {};
  try { progress = JSON.parse(row.progress_json || '{}'); } catch (e) {}
  return json({ user: publicUser(row), progress });
}

async function saveProgress(request, env) {
  const auth = await requireAuth(request, env);
  if (!auth) return json({ error: '未登录' }, 401);
  const body = await request.json().catch(() => ({}));
  const progress = body.progress && typeof body.progress === 'object' ? JSON.stringify(body.progress) : '{}';
  await env.DB
    .prepare('UPDATE users SET progress_json=?, level=?, xp=?, total_done=?, total_right=? WHERE id=?')
    .bind(progress, int(body.level, 1), int(body.xp, 0), int(body.total_done, 0), int(body.total_right, 0), auth.uid)
    .run();
  return json({ ok: true });
}

async function adminUsers(request, env) {
  const g = await requireAdmin(request, env);
  if (g.err) return g.err;
  const { results } = await env.DB
    .prepare('SELECT id,username,role,level,xp,total_done,total_right,banned,created_at,last_login FROM users ORDER BY id DESC')
    .all();
  return json({ users: results });
}

async function adminStats(request, env) {
  const g = await requireAdmin(request, env);
  if (g.err) return g.err;
  const total = await env.DB.prepare('SELECT COUNT(*) c FROM users').first();
  const banned = await env.DB.prepare('SELECT COUNT(*) c FROM users WHERE banned=1').first();
  const sums = await env.DB.prepare('SELECT COALESCE(SUM(total_done),0) td, COALESCE(SUM(total_right),0) tr FROM users').first();
  const active = await env.DB
    .prepare('SELECT COUNT(*) c FROM users WHERE last_login >= ?')
    .bind(new Date(Date.now() - 7 * 864e5).toISOString())
    .first();
  return json({ stats: { total_users: total.c, banned: banned.c, total_done: sums.td, total_right: sums.tr, active_7d: active.c } });
}

async function adminPatchUser(request, env, id) {
  const g = await requireAdmin(request, env);
  if (g.err) return g.err;
  const body = await request.json().catch(() => ({}));
  if (typeof body.banned !== 'undefined') {
    if (String(g.auth.uid) === String(id) && body.banned)
      return json({ error: '不能封禁自己' }, 400);
    await env.DB.prepare('UPDATE users SET banned=? WHERE id=?').bind(body.banned ? 1 : 0, id).run();
  }
  if (body.role === 'admin' || body.role === 'user') {
    await env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(body.role, id).run();
  }
  return json({ ok: true });
}

async function adminDeleteUser(request, env, id) {
  const g = await requireAdmin(request, env);
  if (g.err) return g.err;
  if (String(g.auth.uid) === String(id)) return json({ error: '不能删除自己' }, 400);
  await env.DB.prepare('DELETE FROM users WHERE id=?').bind(id).run();
  return json({ ok: true });
}

// ---------- 鉴权 ----------

async function requireAuth(request, env) {
  const h = request.headers.get('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  return verifyToken(token, secret(env));
}

async function requireAdmin(request, env) {
  const auth = await requireAuth(request, env);
  if (!auth) return { err: json({ error: '未登录' }, 401) };
  const row = await env.DB.prepare('SELECT id,role,banned FROM users WHERE id=?').bind(auth.uid).first();
  if (!row || row.banned) return { err: json({ error: '无权限' }, 403) };
  if (row.role !== 'admin') return { err: json({ error: '需要管理员权限' }, 403) };
  return { auth };
}

function secret(env) {
  return env.AUTH_SECRET || 'dev-only-insecure-secret-change-in-prod';
}

// ---------- 密码哈希（PBKDF2-HMAC-SHA256）----------

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 100000;
  const bits = await pbkdf2(password, salt, iterations);
  return `${iterations}$${b64(salt)}$${b64(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 3) return false;
  const iterations = parseInt(parts[0], 10);
  const salt = ub64(parts[1]);
  const expected = ub64(parts[2]);
  const bits = await pbkdf2(password, salt, iterations);
  return timingSafeEqual(new Uint8Array(bits), expected);
}

async function pbkdf2(password, salt, iterations) {
  const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, km, 256);
}

// ---------- 会话 token（HMAC 签名）----------

async function signToken(payload, key) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmac(body, key);
  return `${body}.${sig}`;
}

async function verifyToken(token, key) {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot < 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = await hmac(body, key);
  if (!timingSafeEqual(strBytes(sig), strBytes(expected))) return null;
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(ub64url(body))); } catch (e) { return null; }
  if (payload.exp && Date.now() > payload.exp) return null;
  return payload;
}

async function hmac(data, key) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data));
  return b64url(new Uint8Array(sig));
}

// ---------- 工具 ----------

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json;charset=utf-8' },
  });
}

function publicUser(row) {
  return {
    id: row.id, username: row.username, role: row.role, level: row.level, xp: row.xp,
    total_done: row.total_done, total_right: row.total_right, banned: row.banned,
    created_at: row.created_at, last_login: row.last_login,
  };
}

function int(v, d) { const n = parseInt(v, 10); return isNaN(n) ? d : n; }
function strBytes(s) { return new TextEncoder().encode(s); }
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}
function b64(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
function ub64(str) { const s = atob(str); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
function b64url(bytes) { return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function ub64url(str) { let s = str.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return ub64(s); }
