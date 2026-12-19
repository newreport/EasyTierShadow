/* EasyTier Shadow — 接入后端实时数据
 *
 * 只在通过 HTTP 打开（后端在同源提供 /api）时启用；直接双击打开 index.html 时
 * 仍然用内置演示数据，互不影响。
 *
 *   登录 / 首次强制改密  →  /api/auth/*
 *   网络列表             →  /api/networks
 *   首帧                 →  /api/snapshot?network=
 *   实时                 →  /api/stream?network=（WebSocket，断线指数退避重连）
 *   历史面板             →  /api/history/*
 *   手工定位             →  PUT /api/nodes/{key}/location
 */
(function () {
  'use strict';

  var S = window.__shadow;
  if (!S || !window.fetch || location.protocol === 'file:') return;

  var T = window.SHADOW_I18N.t;
  var netId = '';
  var ws = null;
  var backoff = 1000;
  var lastApply = 0;
  var pending = null;
  var active = false;

  /* ---------- 小工具 ---------- */

  function api(path, opt) {
    opt = opt || {};
    opt.credentials = 'same-origin';
    opt.headers = opt.headers || {};
    if (opt.body && !opt.headers['Content-Type']) opt.headers['Content-Type'] = 'application/json';
    return fetch(path, opt).then(function (r) {
      return r.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
        if (!r.ok) {
          var msg = (data && data.error) || ('HTTP ' + r.status);
          var err = new Error(msg);
          err.status = r.status;
          throw err;
        }
        return data;
      });
    });
  }

  function $(id) { return document.getElementById(id); }

  function showLogin(msg) {
    var mask = $('loginMask');
    if (!mask) return;
    mask.classList.add('open');
    if (msg) $('loginErr').textContent = msg;
  }

  function hideLogin() {
    var mask = $('loginMask');
    if (mask) mask.classList.remove('open');
  }

  /* ---------- 强制改密面板 ---------- */

  var chgBox = null;
  function ensureChangeBox() {
    if (chgBox) return chgBox;
    var card = document.querySelector('#loginMask .login-card');
    if (!card) return null;
    chgBox = document.createElement('div');
    chgBox.style.display = 'none';
    chgBox.innerHTML =
      '<div class="field"><label>' + T('l.newpwd') + '</label>' +
      '<input class="input" id="chgNew" type="password" autocomplete="new-password"></div>' +
      '<div class="field"><label>' + T('l.newpwd2') + '</label>' +
      '<input class="input" id="chgNew2" type="password" autocomplete="new-password"></div>' +
      '<div class="login-error" id="chgErr"></div>' +
      '<button class="btn primary" id="chgBtn" style="width:100%">' + T('l.changepwd') + '</button>';
    card.appendChild(chgBox);
    $('chgBtn').addEventListener('click', submitChange);
    return chgBox;
  }

  function showChange() {
    var box = ensureChangeBox();
    if (!box) return;
    box.style.display = '';
    $('loginBtn').style.display = 'none';
    $('loginErr').textContent = '';
  }

  function submitChange() {
    var oldPw = $('loginPass').value;
    var a = $('chgNew').value, b = $('chgNew2').value;
    if (a.length < 8) { $('chgErr').textContent = T('l.err.short'); return; }
    if (a !== b) { $('chgErr').textContent = T('l.err.mismatch'); return; }
    api('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({ old: oldPw, new: a })
    }).then(function () {
      // 改密后旧会话全部失效，需要重新登录
      chgBox.style.display = 'none';
      $('loginBtn').style.display = '';
      $('loginPass').value = '';
      $('chgNew').value = '';
      $('chgNew2').value = '';
      showLogin(T('l.err.relogin'));
    }).catch(function (e) {
      $('chgErr').textContent = e.message;
    });
  }

  /* ---------- 登录 ---------- */

  function doLogin() {
    var u = $('loginUser').value.trim();
    var p = $('loginPass').value;
    if (!u || !p) { $('loginErr').textContent = T('l.err.empty'); return; }
    $('loginErr').textContent = '';
    api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: u, password: p })
    }).then(function (res) {
      $('loginPass').value = '';
      if (res.user && res.user.mustChange) {
        showLogin('');
        showChange();
        // 改密要用旧密码，先把它留在输入框里
        $('loginPass').value = p;
        return;
      }
      hideLogin();
      start();
    }).catch(function (e) {
      $('loginErr').textContent = e.message;
    });
  }

  // 接管登录按钮（app.js 里有一个演示用的本地登录逻辑）
  document.addEventListener('click', function (ev) {
    if (!active) return;
    var t = ev.target;
    if (t && t.id === 'loginBtn') {
      ev.preventDefault();
      ev.stopPropagation();
      doLogin();
    }
  }, true);

  document.addEventListener('keydown', function (ev) {
    if (!active) return;
    if (ev.key !== 'Enter') return;
    var mask = $('loginMask');
    if (!mask || !mask.classList.contains('open')) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (chgBox && chgBox.style.display !== 'none') submitChange();
    else doLogin();
  }, true);

  /* ---------- 数据 ---------- */

  function applySnap(snap) {
    if (!snap || !snap.nodes) return;
    if (netId && snap.network && snap.network !== netId) return;
    // 推流可能比渲染快，限制到每 400ms 一帧
    var now = Date.now();
    if (now - lastApply < 400) {
      pending = snap;
      return;
    }
    lastApply = now;
    S.applyLive(snap);
    var st = $('srcStatus');
    if (st) {
      S.setText(st.querySelector('span:last-child'),
        T('status.topo') + ' · ' + (snap.source && snap.source.topology ? snap.source.topology : '—'));
    }
  }

  function flushPending() {
    if (pending) {
      var s = pending;
      pending = null;
      lastApply = 0;
      applySnap(s);
    }
    setTimeout(flushPending, 400);
  }

  function loadNetworks() {
    return api('/api/networks').then(function (list) {
      var sel = $('netSel');
      if (!sel || !list || !list.length) return;
      sel.innerHTML = list.map(function (n) {
        return '<option value="' + n.id + '">' + n.name + '</option>';
      }).join('');
      if (!netId) netId = list[0].id;
      sel.value = netId;
      sel.onchange = function () {
        netId = sel.value;
        loadSnapshot();
        openStream();
      };
    });
  }

  function loadSnapshot() {
    return api('/api/snapshot?network=' + encodeURIComponent(netId))
      .then(applySnap)
      .catch(function (e) {
        if (e.status === 401) { showLogin(); }
      });
  }

  function openStream() {
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    var url = proto + '//' + location.host + '/api/stream?network=' + encodeURIComponent(netId);
    try { ws = new WebSocket(url); } catch (e) { return; }

    ws.onopen = function () { backoff = 1000; };
    ws.onmessage = function (ev) {
      var snap = null;
      try { snap = JSON.parse(ev.data); } catch (e) { return; }
      if (snap && snap.type === 'ping') return;
      applySnap(snap);
    };
    ws.onclose = function () {
      ws = null;
      backoff = Math.min(15000, backoff * 2);
      setTimeout(openStream, backoff);
    };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }

  /* 状态栏与详情面板用的后端状态（每 30 秒刷新一次） */
  function loadStatus() {
    return api('/api/status').then(function (list) {
      var one = null;
      for (var i = 0; i < (list || []).length; i++) {
        if (!netId || list[i].network === netId) { one = list[i]; break; }
      }
      S.state.liveStatus = one || (list && list[0]) || null;
      S.renderStatus();
    }).catch(function () {});
  }

  /* 概览面板的「最近事件」 */
  function loadEvents() {
    var to = Math.floor(Date.now() / 1000);
    return api('/api/history/events?network=' + encodeURIComponent(netId) +
      '&from=' + (to - 7 * 86400) + '&to=' + to + '&limit=200')
      .then(function (evs) {
        S.state.events = (evs || []).map(function (e) {
          return {
            ts: new Date(e.ts * 1000).toLocaleString(),
            type: e.type, typeKey: 'ev.' + e.type,
            target: e.nodeKey || e.edgeKey || '',
            raw: e.message
          };
        });
        if (S.state.view === 'globe' && !S.state.selected) S.renderAll();
      }).catch(function () {});
  }

  function start() {
    S.setLive(true);
    loadNetworks().then(function () {
      loadSnapshot();
      openStream();
      loadStatus();
      loadEvents();
      if (S.refreshEnhanced) S.refreshEnhanced();
      setInterval(loadStatus, 30000);
      setInterval(loadEvents, 30000);
      setInterval(function () { if (S.refreshEnhanced) S.refreshEnhanced(); }, 30000);
    });
  }

  /* ---------- 历史面板 ---------- */

  function rangeSec() {
    var r = S.state.range;
    return r === '1h' ? 3600 : (r === '24h' ? 86400 : 7 * 86400);
  }

  function bucketSec() {
    var r = S.state.range;
    return r === '1h' ? 60 : (r === '24h' ? 900 : 3600);
  }

  window.__shadowLiveRenderHistory = function () {
    var to = Math.floor(Date.now() / 1000);
    var from = to - rangeSec();
    var q = '?network=' + encodeURIComponent(netId) +
      '&from=' + from + '&to=' + to + '&bucket=' + bucketSec();

    // 范围切换按钮（沿用原来的 DOM）
    var box = $('rangeFilters');
    if (box) {
      var ranges = [{ id: '1h', name: T('r.1h') }, { id: '24h', name: T('r.24h') }, { id: '7d', name: T('r.7d') }];
      var wrote = S.setHTML(box, ranges.map(function (r) {
        return '<button class="chip' + (S.state.range === r.id ? ' active' : '') +
          '" data-range="' + r.id + '">' + r.name + '</button>';
      }).join(''));
      if (wrote) box.querySelectorAll('.chip').forEach(function (b) {
        b.addEventListener('click', function () {
          S.state.range = b.getAttribute('data-range');
          window.__shadowLiveRenderHistory();
        });
      });
    }

    Promise.all([
      api('/api/history/traffic' + q).catch(function () { return []; }),
      api('/api/history/latency' + q).catch(function () { return []; }),
      api('/api/history/uptime?network=' + encodeURIComponent(netId) + '&from=' + from + '&to=' + to)
        .catch(function () { return []; }),
      api('/api/history/linktypes?network=' + encodeURIComponent(netId) + '&from=' + from + '&to=' + to)
        .catch(function () { return []; }),
      api('/api/history/events?network=' + encodeURIComponent(netId) + '&from=' + from + '&to=' + to + '&limit=200')
        .catch(function () { return []; })
    ]).then(function (res) {
      var traffic = res[0].map(function (p) { return p.rate / 1e6; });
      var latency = res[1].map(function (p) { return p.latency; });
      if (traffic.length > 1) S.drawLineChart('chartTraffic', traffic, '#2DD4BF', 'Mbps');
      if (latency.length > 1) S.drawLineChart('chartLatency', latency, '#60A5FA', 'ms');

      var lt = res[3];
      var total = 0;
      lt.forEach(function (d) { total += d.count; });
      total = Math.max(1, total);
      var colors = { direct: '#2DD4BF', relay: '#F59E0B', unknown: '#6B7280' };
      S.setHTML($('linkTypeDist'), lt.map(function (d) {
        var pct = Math.round(d.count / total * 100);
        var c = colors[d.type] || '#6B7280';
        return '<div style="margin-bottom:12px">' +
          '<div style="display:flex;justify-content:space-between;font-size:12px;color:#8FB4DE;margin-bottom:4px">' +
          '<span>' + d.type + '</span><span class="num">' + d.count + ' · ' + pct + '%</span></div>' +
          '<div style="height:8px;background:rgba(0,229,255,0.08);border-radius:2px;overflow:hidden">' +
          '<div style="height:100%;width:' + pct + '%;background:' + c + ';box-shadow:0 0 8px ' + c + '"></div></div></div>';
      }).join('') || '<div style="color:#5B82B0;font-size:12px">—</div>');

      var hours = rangeSec() / 3600;
      var tb = document.querySelector('#uptimeTable tbody');
      if (tb) {
        S.setHTML(tb, res[2].map(function (r) {
          var pct = Math.round(r.uptime * 100);
          var cls = pct > 95 ? 'ok' : (pct > 80 ? 'warn' : 'err');
          return '<tr><td>' + r.hostname + '</td><td class="right">' +
            (r.uptime * hours).toFixed(1) + ' ' + T('unit.hour') +
            '</td><td class="right"><span class="tag ' + cls + '">' + pct + '%</span></td></tr>';
        }).join('') || '<tr><td colspan="3" style="color:#5B82B0">—</td></tr>');
      }

      var evs = res[4];
      S.state.events = evs.map(function (e) {
        return {
          ts: new Date(e.ts * 1000).toLocaleString(),
          typeKey: 'ev.' + e.type,
          target: e.nodeKey || e.edgeKey || '',
          raw: e.message
        };
      });
      S.renderEvents();
    });
  };

  /* ---------- 手工定位 ---------- */

  window.__shadowLiveSaveLocation = function (key, lat, lon, city) {
    api('/api/nodes/' + encodeURIComponent(key) + '/location?network=' + encodeURIComponent(netId), {
      method: 'PUT',
      body: JSON.stringify({ lat: lat, lon: lon, city: city })
    }).catch(function (e) {
      console.warn('保存位置失败：', e.message);
    });
  };

  /* ---------- 别名 / 显隐 / 剔除 ---------- */

  window.__shadowLiveSetFlags = function (key, alias, hidden, excluded) {
    api('/api/nodes/' + encodeURIComponent(key) + '/flags?network=' + encodeURIComponent(netId), {
      method: 'PUT',
      body: JSON.stringify({ alias: alias || '', hidden: !!hidden, excluded: !!excluded })
    }).catch(function (e) {
      console.warn('保存节点设置失败：', e.message);
    });
  };

  window.__shadowLiveClearLocation = function (key) {
    api('/api/nodes/' + encodeURIComponent(key) + '/location?network=' + encodeURIComponent(netId), {
      method: 'DELETE'
    }).catch(function (e) {
      console.warn('清除手工位置失败：', e.message);
    });
  };

  /* ---------- 增强节点登记（界面上改，不用改配置 / 重启） ---------- */

  window.__shadowLiveEnhanced = {
    load: function () { return api('/api/enhanced'); },
    save: function (list) {
      return api('/api/enhanced', { method: 'PUT', body: JSON.stringify({ list: list }) });
    },
    reset: function () { return api('/api/enhanced', { method: 'DELETE' }); },
    probe: function (addr) {
      return api('/api/enhanced/probe', { method: 'POST', body: JSON.stringify({ addr: addr }) });
    }
  };

  /* ---------- 登出 ---------- */

  document.addEventListener('click', function (ev) {
    if (!active) return;
    var t = ev.target;
    if (!t || t.getAttribute('data-action') !== 'logout') return;
    ev.preventDefault();
    ev.stopPropagation();
    api('/api/auth/logout', { method: 'POST' }).then(function () {
      if (ws) { try { ws.close(); } catch (e) {} }
      S.setLive(false);
      showLogin();
    });
  }, true);

  /* ---------- 启动探测 ---------- */

  api('/api/auth/session').then(function (res) {
    active = true;
    if (res && res.authenticated) {
      hideLogin();
      start();
    } else {
      showLogin();
    }
  }).catch(function () {
    // 后端不可达：保持演示数据，面板照常可用
    active = false;
  });

  setTimeout(flushPending, 400);
})();
