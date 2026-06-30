// 传思记 前端共享层：云端会话 + 学习进度同步。对现有内容页零侵入，仅需引入本文件。
(function () {
  var SESSION_KEY = 'chuansiji_session';
  var USERS_KEY = 'chuansiji_users';
  var EXCLUDE = [SESSION_KEY, USERS_KEY]; // 不纳入 progress 快照的键

  function getSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch (e) { return null; } }
  function token() { var s = getSession(); return s && s.token ? s.token : null; }

  // 兼容旧页面：把云端 user 写入 chuansiji_users[username]，字段映射回旧驼峰命名
  function setUserCache(user) {
    var users = {};
    try { users = JSON.parse(localStorage.getItem(USERS_KEY)) || {}; } catch (e) {}
    users[user.username] = {
      level: user.level, xp: user.xp,
      totalDone: user.total_done, totalRight: user.total_right,
      role: user.role, created: user.created_at,
    };
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  }

  // 收集除会话/用户库外的所有 localStorage 作为进度快照
  function collectProgress() {
    var p = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (EXCLUDE.indexOf(k) >= 0) continue;
      p[k] = localStorage.getItem(k);
    }
    return p;
  }

  // 等级/经验/做题数：真值在 chuansiji_users[当前用户]，由现有刷题逻辑维护
  function currentStats() {
    var s = getSession(); if (!s) return {};
    var users = {};
    try { users = JSON.parse(localStorage.getItem(USERS_KEY)) || {}; } catch (e) {}
    var u = users[s.username] || {};
    return { level: u.level || 1, xp: u.xp || 0, total_done: u.totalDone || 0, total_right: u.totalRight || 0 };
  }

  function clearBusinessKeys() {
    var del = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (EXCLUDE.indexOf(k) < 0) del.push(k);
    }
    del.forEach(function (k) { localStorage.removeItem(k); });
  }

  // 登录/注册成功后调用：用云端数据覆盖本地，实现跨设备续学
  function pullAndStore(tk) {
    return fetch('/api/me', { headers: { Authorization: 'Bearer ' + tk } })
      .then(function (r) { if (!r.ok) throw new Error('me ' + r.status); return r.json(); })
      .then(function (data) {
        clearBusinessKeys();
        var p = data.progress || {};
        Object.keys(p).forEach(function (k) { try { localStorage.setItem(k, p[k]); } catch (e) {} });
        setUserCache(data.user);
        return data.user;
      });
  }

  var syncing = false;
  function syncUp(useKeepalive) {
    var tk = token(); if (!tk || syncing) return Promise.resolve();
    syncing = true;
    var stats = currentStats();
    var body = JSON.stringify({
      progress: collectProgress(),
      level: stats.level, xp: stats.xp, total_done: stats.total_done, total_right: stats.total_right,
    });
    return fetch('/api/progress', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + tk },
      body: body,
      keepalive: !!useKeepalive,
    }).catch(function () {}).then(function () { syncing = false; });
  }

  // 后台刷新 nav 用户态；token 失效或被封禁则登出
  function refreshNav() {
    var tk = token(); if (!tk) return;
    fetch('/api/me', { headers: { Authorization: 'Bearer ' + tk } })
      .then(function (r) {
        if (r.status === 401 || r.status === 403) { logout(); return null; }
        return r.ok ? r.json() : null;
      })
      .then(function (d) {
        if (!d) return;
        setUserCache(d.user);
        if (typeof window.updateNav === 'function') window.updateNav();
      })
      .catch(function () {});
  }

  function logout() {
    var del = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k !== USERS_KEY) del.push(k); // 清会话 + 所有业务键，保留展示缓存
    }
    del.forEach(function (k) { localStorage.removeItem(k); });
  }

  window.App = {
    getSession: getSession, token: token, pullAndStore: pullAndStore,
    syncUp: syncUp, refreshNav: refreshNav, logout: logout, setUserCache: setUserCache,
  };

  // 自动接管：已登录时刷新 nav，并周期 + 卸载前把进度推上云端
  if (token()) {
    refreshNav();
    setInterval(function () { syncUp(false); }, 15000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') syncUp(true);
    });
    window.addEventListener('pagehide', function () { syncUp(true); });
  }
})();
