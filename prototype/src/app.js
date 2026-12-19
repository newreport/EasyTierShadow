/* EasyTier Shadow 原型 — 暗色 3D 地球监控大屏
 * 依赖：three.js r159（全局 THREE）、内联数据 window.__SHADOW_DATA__、字典 window.SHADOW_I18N
 * 说明：原型使用演示数据，接口结构与 docs/02 中定义的快照一致。
 */
(function () {
  'use strict';

  var I18N = window.SHADOW_I18N;
  var T = I18N.t;
  var DATA = window.__SHADOW_DATA__ || {};

  var R = 100;                 // 地球半径（世界单位）
  var FOV = 45;                // 相机视角
  var DEG = Math.PI / 180;

  function lang() { return window.__SHADOW_LANG__ || 'zh'; }
  function langIdx() { return I18N.index(lang()); }
  function pickName(arr) {
    if (!arr || !arr.length) return '';
    var v = arr[langIdx()];
    if (v === undefined || v === null || v === '') v = arr[1];
    if (v === undefined || v === null || v === '') v = arr[0];
    return v || '';
  }

  /* ================================================================
   * 演示数据（结构对齐后端快照）
   * 一个 easytier-core 进程可以跑多个网络实例（多份配置 + 全局单例 RPC），
   * 这里用两份演示网络：demo-net（部分节点开 RPC）与 full-rpc-net（全部节点开 RPC）
   * ================================================================ */

  /* 节点定义
   *   m1 = 管理节点 B2（Shadow 自带的 easytier-core，self）
   *   b1 = 与 B2 同一台服务器上的普通节点 B1（地理坐标完全相同）
   *   其余为普通节点
   * ================================================================ */

  var NODE_DEFS = [
    { key: 'm1', hostname: 'sh-shadow', role: 'mgmt', city: '上海', lat: 31.23, lon: 121.47,
      version: '2.6.4-70e69a38', nat: 'FullCone', publicIps: ['101.89.44.12'], ports: [11010, 11012],
      listeners: ['tcp://0.0.0.0:11010', 'udp://0.0.0.0:11010', 'ws://0.0.0.0:11011/'] },
    { key: 'b1', hostname: 'sh-node', role: 'normal', host: 'm1', city: '上海', lat: 31.23, lon: 121.47,
      version: '2.6.4-70e69a38', nat: 'FullCone', publicIps: ['101.89.44.12'], ports: [11010, 11010],
      listeners: ['tcp://0.0.0.0:11010', 'udp://0.0.0.0:11010'] },
    { key: 'n2', hostname: 'bj-gw', role: 'normal', city: '北京', lat: 39.90, lon: 116.40,
      version: '2.6.4-70e69a38', nat: 'PortRestricted', publicIps: ['123.118.72.31'], ports: [11010, 11010],
      listeners: ['tcp://0.0.0.0:11010', 'udp://0.0.0.0:11010'] },
    { key: 'n3', hostname: 'gz-node', role: 'normal', city: '广州', lat: 23.13, lon: 113.26,
      version: '2.6.3-1a2b3c4d', nat: 'Restricted', publicIps: ['113.108.22.90'], ports: [11010, 11010],
      listeners: ['tcp://0.0.0.0:11010'] },
    { key: 'n4', hostname: 'cd-node', role: 'normal', city: '成都', lat: 30.57, lon: 104.06, custom: true,
      version: '2.6.4-70e69a38', nat: 'FullCone', publicIps: ['118.112.30.7'], ports: [11010, 11010],
      listeners: ['udp://0.0.0.0:11010'] },
    { key: 'n5', hostname: 'hk-edge', role: 'normal', city: '香港', lat: 22.32, lon: 114.17,
      version: '2.6.4-70e69a38', nat: 'FullCone', publicIps: ['203.198.44.2'], ports: [11010, 11012],
      listeners: ['tcp://0.0.0.0:11010', 'wss://0.0.0.0:11012/'] },
    { key: 'n6', hostname: 'tk-node', role: 'normal', city: '东京', lat: 35.68, lon: 139.69,
      version: '2.6.2-9f8e7d6c', nat: 'Symmetric', publicIps: ['45.83.220.11'], ports: [11010, 11010],
      listeners: ['tcp://0.0.0.0:11010'] },
    { key: 'n7', hostname: 'fra-node', role: 'normal', city: '法兰克福', lat: 50.11, lon: 8.68,
      version: '2.6.4-70e69a38', nat: 'PortRestricted', publicIps: ['138.201.92.4'], ports: [11010, 11010],
      listeners: ['tcp://0.0.0.0:11010', 'udp://0.0.0.0:11010'] },
    { key: 'n8', hostname: 'va-node', role: 'normal', city: '阿什本', lat: 39.04, lon: -77.49,
      version: '2.6.4-70e69a38', nat: 'FullCone', publicIps: ['52.90.118.77'], ports: [11010, 11010],
      listeners: ['tcp://0.0.0.0:11010'] },
    { key: 'n9', hostname: 'sg-node', role: 'normal', city: '新加坡', lat: 1.35, lon: 103.82,
      version: '2.6.4-70e69a38', nat: 'FullCone', publicIps: ['139.162.20.8'], ports: [11010, 11012],
      listeners: ['tcp://0.0.0.0:11010', 'udp://0.0.0.0:11010'] },
    { key: 'n10', hostname: 'syd-node', role: 'normal', city: '悉尼', lat: -33.87, lon: 151.21,
      version: '2.6.3-1a2b3c4d', nat: 'Restricted', publicIps: ['13.237.88.1'], ports: [11010, 11010],
      listeners: ['tcp://0.0.0.0:11010'] },
    { key: 'n11', hostname: 'lab-nas', role: 'normal', city: null, lat: null, lon: null,
      version: '2.6.2-9f8e7d6c', nat: 'Symmetric', publicIps: [], ports: [], listeners: [] }
  ];

  var DEF_BY_KEY = {};
  NODE_DEFS.forEach(function (d) { DEF_BY_KEY[d.key] = d; });

  function mkNodes(subnet, opt) {
    return NODE_DEFS.map(function (d, i) {
      var enhanced = opt.enhancedAll ? true : (opt.enhanced || []).indexOf(d.key) >= 0;
      return {
        key: d.key, hostname: d.hostname, ipv4: subnet + '.' + (i + 1),
        version: d.version, nat: d.nat,
        publicIps: d.publicIps.slice(), ports: d.ports.slice(), listeners: d.listeners.slice(),
        online: (opt.offline || []).indexOf(d.key) < 0,
        geo: d.lat === null
          ? { source: 'unknown', lat: null, lon: null, city: null }
          : { source: d.custom ? 'custom' : 'ip', lat: d.lat, lon: d.lon, city: d.city },
        enhanced: d.role === 'mgmt' ? false : enhanced,   // 管理节点自己就是采集方，不需要再开 RPC
        self: d.role === 'mgmt',
        role: d.role,
        host: d.host || null,          // 同主机的另一个节点（用于标记错位与连线去重叠）
        alias: '',                     // 节点名（别名），为空时显示「原名称（虚拟 IP）」
        hidden: false,                 // 隐藏：界面不显示，不影响采集与历史
        excluded: false,               // 剔除：从采集与统计中排除
        imp: 0                         // 重要性 0..1
      };
    });
  }

  /* 单条「上报」：reporter 看到自己与 peer 之间的这条边
   * （tx / rx 是从 reporter 视角说的，合并时再归一到统一方向） */
  function edgeRaw(reporter, peer) {
    var A = DEF_BY_KEY[reporter], B = DEF_BY_KEY[peer];
    var km = (A.lat === null || B.lat === null) ? 1500 : greatCircleKm(A.lat, A.lon, B.lat, B.lon);
    var h = hashStr(reporter + '>' + peer);
    var r1 = (h % 997) / 997;
    var r2 = (Math.floor(h / 7) % 991) / 991;
    var r3 = (Math.floor(h / 13) % 983) / 983;
    var relay = r1 < 0.15 || km > 9500;
    var proto = relay ? 'tcp' : ['udp', 'udp', 'udp', 'tcp', 'wg', 'ws', 'wss', 'quic', 'faketcp'][Math.floor(r2 * 9)];
    var latency = Math.max(1.5, km / 85 + 5 + r3 * 12) * (relay ? 1.7 : 1);
    var loss = relay ? Math.round(r3 * 18) / 10 : (r2 > 0.88 ? Math.round(r3 * 6) / 10 : 0);
    var base = 2.5e5 * Math.pow(420, r2);
    // 演示用的平均块大小（字节）：小包 400 ~ 大块 2200，对应真实链路上的 Δ字节 ÷ Δ包数
    var blkTx = Math.round(400 + r1 * 1200 + (r2 > 0.7 ? 600 : 0));
    var blkRx = Math.round(400 + r3 * 1200 + (r1 > 0.7 ? 600 : 0));
    var tx = Math.round(base * (0.55 + 0.9 * r3));
    var rx = Math.round(base * (0.35 + 0.85 * r1));
    return {
      peer: peer, type: relay ? 'relay' : 'direct', proto: proto,
      latency: Math.round(latency * 10) / 10, loss: loss,
      tx: tx, rx: rx,
      txPkts: Math.max(1, Math.round(tx / blkTx)), rxPkts: Math.max(1, Math.round(rx / blkRx))
    };
  }

  /* 上报来源：
   *   1) Shadow 自己的 core（B2）—— 不需要任何节点开 RPC，永远能看到自己与所有对端的边
   *   2) 开了 RPC 的节点 —— 各自上报自己的对端边（与 B2 上报重复的边会被去重）
   *   离线节点不产生任何边：EasyTier 里对端消失后 peer / route 列表里就没有它了，
   *   监控面板的「离线」是从节点清单里推断的，连线本来就不存在 */
  function mkReports(enhancedKeys, offlineKeys) {
    var off = offlineKeys || [];
    var keys = NODE_DEFS.map(function (d) { return d.key; })
      .filter(function (k) { return off.indexOf(k) < 0; });
    var reports = [];
    reports.push({
      src: 'self', node: 'm1',
      edges: keys.filter(function (k) { return k !== 'm1'; }).map(function (k) { return edgeRaw('m1', k); })
    });
    enhancedKeys.forEach(function (k) {
      if (k === 'm1' || off.indexOf(k) >= 0) return;
      reports.push({
        src: k, node: k,
        edges: keys.filter(function (o) { return o !== k; }).map(function (o) { return edgeRaw(k, o); })
      });
    });
    return reports;
  }

  /* 合并 + 去重：无向对 (a,b) 只保留一条；方向归一到 a→b / b→a */
  function mergeEdges(reports) {
    var map = {}, order = [], raw = 0;
    reports.forEach(function (rep) {
      rep.edges.forEach(function (r) {
        raw++;
        var lo = rep.node < r.peer ? rep.node : r.peer;
        var hi = rep.node < r.peer ? r.peer : rep.node;
        var key = lo + '|' + hi;
        var tx = rep.node === lo ? r.tx : r.rx;      // 归一后 a→b 的速率
        var rx = rep.node === lo ? r.rx : r.tx;
        var txP = rep.node === lo ? r.txPkts : r.rxPkts;
        var rxP = rep.node === lo ? r.rxPkts : r.txPkts;
        var cur = map[key];
        if (!cur) {
          cur = map[key] = {
            a: lo, b: hi, type: r.type, proto: r.proto,
            latency: r.latency, loss: r.loss, rateAB: tx, rateBA: rx,
            pktsAB: txP, pktsBA: rxP,
            srcs: [], _lat: [], _loss: []
          };
          order.push(key);
        }
        cur.srcs.push(rep.src);
        cur._lat.push(r.latency);
        cur._loss.push(r.loss);
      });
    });
    var edges = order.map(function (k) {
      var e = map[k];
      var sumLat = 0, sumLoss = 0;
      e._lat.forEach(function (v) { sumLat += v; });
      e._loss.forEach(function (v) { sumLoss += v; });
      e.latency = Math.round(sumLat / e._lat.length * 10) / 10;   // 多来源取平均
      e.loss = Math.round(sumLoss / e._loss.length * 10) / 10;
      var uniq = [];
      e.srcs.forEach(function (s) { if (uniq.indexOf(s) < 0) uniq.push(s); });
      e.srcs = uniq;
      delete e._lat; delete e._loss;
      return e;
    });
    return { edges: edges, raw: raw };
  }

  function mkNet(id, opt) {
    var nodes = mkNodes(opt.subnet, opt);
    var enhancedKeys = nodes.filter(function (n) { return n.enhanced; }).map(function (n) { return n.key; });
    var reports = mkReports(enhancedKeys, opt.offline || []);
    var merged = mergeEdges(reports);
    return {
      id: id, name: id, instance: 'shadow@' + id,
      nodes: nodes, edges: merged.edges, rawCount: merged.raw,
      reports: reports, events: opt.events
    };
  }

  var NETWORKS = [
    mkNet('demo-net', {
      subnet: '10.126.126', enhanced: ['n5', 'n9'], offline: ['n10'],
      events: [
        { ts: '10:42:18', typeKey: 'ev.offline', target: 'syd-node', msgKey: 'ev.msg.offline', vars: null },
        { ts: '10:31:02', typeKey: 'ev.connchange', target: 'sh-shadow ↔ fra-node', msgKey: 'ev.msg.relay', vars: null },
        { ts: '09:58:47', typeKey: 'ev.online', target: 'lab-nas', msgKey: 'ev.msg.join', vars: null },
        { ts: '09:20:11', typeKey: 'ev.locupdate', target: 'cd-node', msgKey: 'ev.msg.loc', vars: { c: '成都' } },
        { ts: '08:47:33', typeKey: 'ev.online', target: 'hk-edge', msgKey: 'ev.msg.enhanced', vars: null }
      ]
    }),
    mkNet('full-rpc-net', {
      subnet: '10.126.127', enhancedAll: true, offline: [],
      events: [
        { ts: '11:02:44', typeKey: 'ev.online', target: 'syd-node', msgKey: 'ev.msg.enhanced', vars: null },
        { ts: '10:51:20', typeKey: 'ev.connchange', target: 'bj-gw ↔ va-node', msgKey: 'ev.msg.relay', vars: null },
        { ts: '10:12:07', typeKey: 'ev.online', target: 'lab-nas', msgKey: 'ev.msg.enhanced', vars: null },
        { ts: '09:44:35', typeKey: 'ev.connchange', target: 'sh-shadow ↔ hk-edge', msgKey: 'ev.msg.direct', vars: null },
        { ts: '09:03:58', typeKey: 'ev.online', target: 'tk-node', msgKey: 'ev.msg.enhanced', vars: null }
      ]
    })
  ];

  /* 协议表（静态先验，RPC 不提供「校验位比重」这类元数据）
   *   color     协议族颜色              —— 基础层
   *   dash      线型 = 可靠性            —— 基础层：可靠 → 实线；不可靠 → 虚线；中继 → 点划线
   *   auth      校验 / 加密比重 0..1     —— 细节层：外层辉光厚度
   *   reliable  传输是否可靠            —— 细节层：不可靠协议的丢包表现为虚线缺口
   * EasyTier 支持的隧道：tcp / udp / ws / wss / wg / quic / faketcp / ring */
  var LINK_TYPES = [
    { id: 'udp', color: '#2DD4BF', dash: [7, 5], auth: 0.20, reliable: false },
    { id: 'tcp', color: '#60A5FA', dash: null, auth: 0.20, reliable: true },
    { id: 'wg', color: '#A3E635', dash: [7, 5], auth: 1.00, reliable: false },
    { id: 'ws', color: '#F472B6', dash: null, auth: 0.35, reliable: true },
    { id: 'wss', color: '#E879F9', dash: null, auth: 0.90, reliable: true },
    { id: 'quic', color: '#A78BFA', dash: null, auth: 1.00, reliable: true },
    { id: 'faketcp', color: '#38BDF8', dash: [7, 5], auth: 0.20, reliable: false },
    { id: 'relay', color: '#F59E0B', dash: [10, 4, 2, 4], auth: 0.40, reliable: true },
    { id: 'unknown', color: '#6B7280', dash: [1, 8], auth: 0.10, reliable: false }
  ];

  var OFFLINE_STYLE = { id: 'offline', color: '#4B5B72', dash: [3, 4] };

  // 管理节点（B2）的连线：颜色/线型仍按协议走，外面再套一层连续的冷白护套，
  // 与普通节点之间的连线区分开
  var MGMT_SHEATH = '#C6F3FF';
  var MGMT_SHEATH_W = 4.6;      // 护套宽度（像素）
  var MGMT_SHEATH_A = 0.30;     // 护套不透明度
  var MGMT_OFFSET = 2.4;        // 「全部显示」时管理线侧移量（世界单位）
  var MGMT_HEIGHT = 1.45;       // 「全部显示」时管理线弧顶抬高倍率

  // 收发方向色（异色模式用）
  var DIR_COLORS = { AB: '#7CF5FF', BA: '#FF6FB5' };

  function linkName(id) { return T('link.' + id); }

  /* ================================================================
   * 状态
   * ================================================================ */

  var state = {
    view: 'globe',
    selected: null,
    hover: null,
    filter: 'all',
    search: '',
    hiddenTypes: {},
    split: false,
    autoRotate: false,
    beat: 2.4,
    speed: 0.12,
    poll: 1000,
    webPort: 8787,
    rpcPort: 15888,
    heartMode: 'B',            // A 线本体位移 / B 逐像素 shader 带（默认）/ C 亮度线宽脉冲
    scope: 'both',             // mgmt 只看管理节点 / normal 只看普通节点 / both 全部
    tideScale: 1,              // 潮汐扩散波大小倍率（设置页可调）
    particleMode: 'solid-diff', // solid-same / solid-diff / ring-same / ring-diff
    rhythm: 'comet',           // 传输律动：comet 彗星拖尾 / runner 流光段 / train 数据包队列 / ants 流动虚线 / off
    beatStrip: true,           // 地球下方心跳带：每对节点一条很淡的折线波动，与传输线一一对应
    beatFold: false,           // 心跳带折叠
    ripple: true,              // 到达涟漪（可叠加在 comet / runner / train 上）
    legendFold: false,         // 图例第二行折叠
    slowmo: 10,                // 慢放倍率：1 秒动画 = 100 ms 真实（各条线相对快慢按真实比例）
    blockRef: 1400,            // 块大小参考值（典型 MTU 载荷，字节）
    texSize: 4096,
    net: 'demo-net',
    rotX: 0.52,
    rotY: 2.88,
    velX: 0,
    velY: 0,
    dist: 3.0,
    dragging: false,
    moved: 0,
    lastX: 0,
    lastY: 0,
    loggedIn: true,
    t: 0,
    nodes: [],
    edges: [],
    events: [],
    screenNodes: [],
    eventsPage: 0,
    range: '24h'
  };

  var nodeByKey = {};
  var coloc = {};

  function curNet() {
    for (var i = 0; i < NETWORKS.length; i++) if (NETWORKS[i].id === state.net) return NETWORKS[i];
    return NETWORKS[0];
  }

  function applyNetwork(id) {
    state.net = id;
    var net = curNet();
    state.nodes = net.nodes;
    state.edges = net.edges;
    state.events = net.events;
    nodeByKey = {};
    state.nodes.forEach(function (n) { nodeByKey[n.key] = n; });
    // 同主机节点（B1 / B2）分组：标记错位显示，避免重叠
    var groups = {};
    state.nodes.forEach(function (n) {
      var k = n.host || n.key;
      (groups[k] = groups[k] || []).push(n.key);
    });
    coloc = {};
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.length < 2) return;
      g.forEach(function (key) {
        coloc[key] = { others: g.filter(function (o) { return o !== key; }) };
      });
    });
    state.selected = null;
    state.eventsPage = 0;
    computeImportance();
  }

  /* 可见性：hidden 只影响本机显示，excluded 同时从统计里排除 */
  function isShown(n) { return !n.hidden && !n.excluded; }
  function isCounted(n) { return !n.excluded; }
  function statNodes() { return state.nodes.filter(isCounted); }
  function statEdges() {
    return state.edges.filter(function (e) {
      var A = nodeByKey[e.a], B = nodeByKey[e.b];
      return A && B && isCounted(A) && isCounted(B);
    });
  }
  function shownEdges() {
    return state.edges.filter(function (e) {
      var A = nodeByKey[e.a], B = nodeByKey[e.b];
      return A && B && isShown(A) && isShown(B);
    });
  }

  /* 管理节点（B2）相关：连线范围开关用 */
  function isMgmtEdge(e) {
    var A = nodeByKey[e.a], B = nodeByKey[e.b];
    return !!((A && A.role === 'mgmt') || (B && B.role === 'mgmt'));
  }
  function edgeInScope(e) {
    if (state.scope === 'mgmt') return isMgmtEdge(e);
    if (state.scope === 'normal') return !isMgmtEdge(e);
    return true;
  }
  function scopeCounts() {
    var m = 0, n = 0;
    statEdges().forEach(function (e) { if (isMgmtEdge(e)) m++; else n++; });
    return { mgmt: m, normal: n, all: m + n };
  }

  function dispName(n) {
    return (n.alias && n.alias.trim()) ? n.alias.trim() : n.hostname;
  }
  function dispNameIp(n) {
    return (n.alias && n.alias.trim()) ? n.alias.trim() : (n.hostname + '（' + n.ipv4 + '）');
  }

  /* 节点重要性：直连节点数 + 收发数据量 + 平均延迟 加权，0..1 */
  function computeImportance() {
    var ns = statNodes();
    var maxDeg = 1, maxRate = 1, maxLat = 1;
    ns.forEach(function (n) {
      var es = statEdges().filter(function (e) { return e.a === n.key || e.b === n.key; });
      var deg = 0, rate = 0, lat = 0, latN = 0;
      es.forEach(function (e) {
        if (e.type === 'direct') deg++;
        rate += (e.rateAB || 0) + (e.rateBA || 0);
        lat += e.latency; latN++;
      });
      n._deg = deg;
      n._rate = rate;
      n._lat = latN ? lat / latN : 0;
      if (deg > maxDeg) maxDeg = deg;
      if (rate > maxRate) maxRate = rate;
      if (n._lat > maxLat) maxLat = n._lat;
    });
    ns.forEach(function (n) {
      var a = n._deg / maxDeg;
      var b = Math.log1p(n._rate) / Math.log1p(maxRate);
      var c = 1 - (n._lat / maxLat);
      var s = 0.45 * a + 0.35 * b + 0.20 * c;
      if (!n.online) s *= 0.35;
      n.imp = Math.max(0, Math.min(1, s));
    });
  }


  /* 城市名多语言查表：演示节点的城市来自 IP 库，这里用点位数据做本地化 */
  var CITY_LOOKUP = {};
  if (DATA.places && DATA.places.features) {
    DATA.places.features.forEach(function (p) {
      var zh = p.n && p.n[0];
      if (!zh) return;
      if (!CITY_LOOKUP[zh]) CITY_LOOKUP[zh] = p.n;
      var base = zh.replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|地区|市|省)$/, '');
      if (base && !CITY_LOOKUP[base]) CITY_LOOKUP[base] = p.n;
    });
  }
  var CITY_ALIAS = {
    '东京': ['东京', 'Tokyo', '東京', 'Tokyo', '도쿄', 'Tokio', 'Tokio', 'Tokyo', 'توکیو'],
    '法兰克福': ['法兰克福', 'Frankfurt', 'フランクフルト', 'Francfort', '프랑크푸르트', 'Frankfurt',
      'Fráncfort', 'Francoforte', 'فرانکفورت'],
    '阿什本': ['阿什本', 'Ashburn', 'アッシュバーン', 'Ashburn', '애쉬번', 'Ashburn', 'Ashburn', 'Ashburn',
      'اشبرن'],
    '新加坡': ['新加坡', 'Singapore', 'シンガポール', 'Singapour', '싱가포르', 'Singapur', 'Singapur',
      'Singapore', 'سنگاپور'],
    '悉尼': ['悉尼', 'Sydney', 'シドニー', 'Sydney', '시드니', 'Sydney', 'Sídney', 'Sydney', 'سیدنی']
  };
  Object.keys(CITY_ALIAS).forEach(function (k) { if (!CITY_LOOKUP[k]) CITY_LOOKUP[k] = CITY_ALIAS[k]; });

  function cityName(zh) {
    if (!zh) return '';
    var n = CITY_LOOKUP[zh];
    return n ? pickName(n) : zh;
  }

  /* ================================================================
   * 几何工具
   * ================================================================ */

  function latLonToVec(lat, lon, radius) {
    var phi = (90 - lat) * DEG;
    var theta = (lon + 180) * DEG;
    var s = Math.sin(phi);
    return {
      x: -radius * s * Math.cos(theta),
      y: radius * Math.cos(phi),
      z: radius * s * Math.sin(theta)
    };
  }

  function vecToLatLon(p) {
    var len = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z) || 1;
    var phi = Math.acos(Math.max(-1, Math.min(1, p.y / len)));
    var theta = Math.atan2(p.z, -p.x);
    var lon = theta / DEG - 180;
    if (lon < -180) lon += 360;
    if (lon > 180) lon -= 360;
    return { lat: 90 - phi / DEG, lon: lon };
  }

  function rotate(p) {
    var cb = Math.cos(state.rotY), sb = Math.sin(state.rotY);
    var x = p.x * cb + p.z * sb;
    var z = -p.x * sb + p.z * cb;
    var y = p.y;
    var ca = Math.cos(state.rotX), sa = Math.sin(state.rotX);
    return { x: x, y: y * ca - z * sa, z: y * sa + z * ca };
  }

  function unrotate(q) {
    var ca = Math.cos(-state.rotX), sa = Math.sin(-state.rotX);
    var y = q.y * ca - q.z * sa;
    var z = q.y * sa + q.z * ca;
    var x = q.x;
    var cb = Math.cos(-state.rotY), sb = Math.sin(-state.rotY);
    return { x: x * cb + z * sb, y: y, z: -x * sb + z * cb };
  }

  var view = { w: 1, h: 1, dpr: 1, f: 1, aspect: 1 };

  function project(q) {
    var depth = state.dist * R - q.z;
    if (depth <= 1) return null;
    var ndcX = (q.x * view.f / view.aspect) / depth;
    var ndcY = (q.y * view.f) / depth;
    return {
      x: (ndcX * 0.5 + 0.5) * view.w,
      y: (1 - (ndcY * 0.5 + 0.5)) * view.h,
      depth: depth,
      scale: view.f * view.h * 0.5 / depth
    };
  }

  function occluded(q) {
    var D = state.dist * R;
    var dx = q.x, dy = q.y, dz = q.z - D;
    var len2 = dx * dx + dy * dy + dz * dz;
    if (len2 < 1e-9) return false;
    var t = -(D * dz) / len2;
    if (t <= 0 || t >= 1) return false;
    var cx = t * dx, cy = t * dy, cz = D + t * dz;
    return (cx * cx + cy * cy + cz * cz) < R * R * 0.985;
  }

  function screenToSphere(sx, sy) {
    var ndcX = (sx / view.w) * 2 - 1;
    var ndcY = 1 - (sy / view.h) * 2;
    var dir = { x: ndcX * view.aspect / view.f, y: ndcY / view.f, z: -1 };
    var D = state.dist * R;
    var t = D - R;
    var hit = { x: dir.x * t, y: dir.y * t, z: D + dir.z * t };
    return unrotate(hit);
  }

  function focusAngles(lat, lon) {
    var p = latLonToVec(lat, lon, 1);
    var b = Math.atan2(-p.x, p.z);
    var qz = Math.sqrt(p.x * p.x + p.z * p.z);
    var a = Math.atan2(p.y, qz);
    return { a: a, b: b };
  }

  function greatCircleKm(lat1, lon1, lat2, lon2) {
    var p1 = latLonToVec(lat1, lon1, 1), p2 = latLonToVec(lat2, lon2, 1);
    var d = Math.max(-1, Math.min(1, p1.x * p2.x + p1.y * p2.y + p1.z * p2.z));
    return Math.acos(d) * 6371;
  }

  function hashStr(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) >>> 0; }
    return h;
  }

  /* ================================================================
   * 地球（three.js）
   * ================================================================ */

  var renderer, scene, camera, globeGroup, overlayCanvas, octx;
  var globeMesh = null;
  var ribbonGroup = new THREE.Group();

  /* 人工边判定：南极洲环在 180° 经线与极点处有闭合边，不能当国界画 */
  function isArtificialSegment(lon1, lat1, lon2, lat2) {
    if (lat1 < -89.5 && lat2 < -89.5) return true;            // 极点闭合边
    if (Math.abs(lon1) > 179.99 && Math.abs(lon2) > 179.99) return true;   // 180° 经线人工边
    return false;
  }

  function buildLandCanvas(size) {
    var W = size || 4096, H = W / 2;
    var K = W / 4096;                       // 线宽 / 点径随贴图尺寸缩放
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d');

    // 海洋：纵向微渐变，避免死黑
    var ocean = g.createLinearGradient(0, 0, 0, H);
    ocean.addColorStop(0, '#071630');
    ocean.addColorStop(0.5, '#050F22');
    ocean.addColorStop(1, '#071630');
    g.fillStyle = ocean;
    g.fillRect(0, 0, W, H);

    function px(lon) { return (lon + 180) / 360 * W; }
    function py(lat) { return (90 - lat) / 180 * H; }

    // 经纬网格（低透明度，仅辅助定位）
    g.strokeStyle = 'rgba(56, 132, 214, 0.16)';
    g.lineWidth = 1 * K;
    for (var lon = -180; lon <= 180; lon += 15) {
      g.beginPath(); g.moveTo(px(lon), 0); g.lineTo(px(lon), H); g.stroke();
    }
    for (var lat = -75; lat <= 75; lat += 15) {
      g.beginPath(); g.moveTo(0, py(lat)); g.lineTo(W, py(lat)); g.stroke();
    }

    // 一个要素的所有环合并进同一条路径（外环 + 洞），否则 beginPath 会把前面的环丢掉
    // 注意：断点处只重置 pen，不能 closePath —— 否则会把人工边两端连成一条横穿地图的斜线
    function traceFeature(ctx, polys, pxFn, pyFn, skipArtificial) {
      ctx.beginPath();
      for (var i = 0; i < polys.length; i++) {
        var rings = polys[i];
        for (var j = 0; j < rings.length; j++) {
          var r = rings[j];
          if (r.length < 4) continue;
          var pen = false;
          for (var k = 0; k < r.length; k += 2) {
            var x = pxFn(r[k]), y = pyFn(r[k + 1]);
            if (k > 0) {
              var jump = Math.abs(r[k] - r[k - 2]) > 180;
              // 南极洲在极点处的跨 180° 闭合边直接连到画布底边，不能断开
              var polar = r[k + 1] < -89.5 && r[k - 1] < -89.5;
              if (jump && !polar) { pen = false; }
              else if (skipArtificial && isArtificialSegment(r[k - 2], r[k - 1], r[k], r[k + 1])) {
                pen = false;
                continue;
              }
            }
            if (!pen) { ctx.moveTo(x, y); pen = true; }
            else ctx.lineTo(x, y);
          }
        }
      }
    }

    // 低分辨率陆地掩膜，用于点阵陆地的落点判定
    var MW = Math.round(W / 4), MH = Math.round(H / 4);
    var mc = document.createElement('canvas');
    mc.width = MW; mc.height = MH;
    var mg = mc.getContext('2d');
    function mpx(lon) { return (lon + 180) / 360 * MW; }
    function mpy(lat) { return (90 - lat) / 180 * MH; }
    if (DATA.world) {
      mg.fillStyle = '#fff';
      for (var mf = 0; mf < DATA.world.features.length; mf++) {
        traceFeature(mg, DATA.world.features[mf].polys, mpx, mpy);
        mg.fill('evenodd');
      }
    }
    var mask = mg.getImageData(0, 0, MW, MH).data;
    function isLand(lo, la) {
      var x = Math.floor(mpx(lo)), y = Math.floor(mpy(la));
      if (x < 0 || x >= MW || y < 0 || y >= MH) return false;
      return mask[(y * MW + x) * 4 + 3] > 128;
    }

    if (DATA.world) {
      var feats = DATA.world.features;
      for (var f = 0; f < feats.length; f++) {
        traceFeature(g, feats[f].polys, px, py);
        g.fillStyle = '#112E56';
        g.fill('evenodd');
      }
      g.strokeStyle = '#3A82D0';
      g.lineWidth = 1.5 * K;
      g.lineJoin = 'round';
      for (var f2 = 0; f2 < feats.length; f2++) {
        traceFeature(g, feats[f2].polys, px, py, true);
        g.stroke();
      }
    }

    // 点阵陆地：按纬度补偿经度步长，保证球面上点距均匀
    g.fillStyle = 'rgba(120, 196, 255, 0.68)';
    for (var dLat = -84; dLat <= 84; dLat += 2) {
      var step = 2 / Math.max(0.3, Math.cos(dLat * DEG));
      for (var dLon = -180; dLon < 180; dLon += step) {
        if (!isLand(dLon, dLat)) continue;
        g.beginPath();
        g.arc(px(dLon), py(dLat), 1.5 * K, 0, Math.PI * 2);
        g.fill();
      }
    }

    if (DATA.provinces) {
      g.strokeStyle = 'rgba(47, 111, 184, 0.55)';
      g.lineWidth = 0.9 * K;
      for (var p = 0; p < DATA.provinces.features.length; p++) {
        traceFeature(g, DATA.provinces.features[p].polys, px, py);
        g.stroke();
      }
    }

    // 美/加/俄/巴一级行政区
    if (DATA.admin1) {
      g.strokeStyle = 'rgba(47, 111, 184, 0.42)';
      g.lineWidth = 0.8 * K;
      for (var a1 = 0; a1 < DATA.admin1.features.length; a1++) {
        traceFeature(g, DATA.admin1.features[a1].polys, px, py, true);
        g.stroke();
      }
    }

    if (DATA.dashline) {
      g.fillStyle = '#3E7CC4';
      g.strokeStyle = '#5A9BE0';
      g.lineWidth = 1.4 * K;
      for (var d = 0; d < DATA.dashline.features.length; d++) {
        traceFeature(g, DATA.dashline.features[d].polys, px, py);
        g.fill();
        g.stroke();
      }
    }

    return c;
  }

  function buildLineSegments(features, radius, color, opacity, skipArtificial) {
    var pos = [];
    function pushRing(ring) {
      for (var k = 0; k + 3 < ring.length; k += 2) {
        var lon1 = ring[k], lat1 = ring[k + 1], lon2 = ring[k + 2], lat2 = ring[k + 3];
        if (Math.abs(lon1 - lon2) > 180) continue;
        if (skipArtificial && isArtificialSegment(lon1, lat1, lon2, lat2)) continue;
        var a = latLonToVec(lat1, lon1, radius), b = latLonToVec(lat2, lon2, radius);
        pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    features.forEach(function (f) {
      f.polys.forEach(function (poly) { poly.forEach(pushRing); });
    });
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    var mat = new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: opacity });
    return new THREE.LineSegments(geo, mat);
  }

  function buildBorderLines() {
    return buildLineSegments(DATA.world ? DATA.world.features : [], R * 1.002, 0x3d7fc4, 0.6, true);
  }

  function buildAdmin1Lines() {
    return buildLineSegments(DATA.admin1 ? DATA.admin1.features : [], R * 1.0015, 0x2f6fb8, 0.38, true);
  }

  function buildDashLines() {
    return buildLineSegments(DATA.dashline ? DATA.dashline.features : [], R * 1.004, 0x6b82ad, 0.9, false);
  }

  function initGlobe() {
    var wrap = document.getElementById('globeWrap');
    var glCanvas = document.getElementById('gl');
    overlayCanvas = document.getElementById('overlay');
    octx = overlayCanvas.getContext('2d');

    renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, alpha: false });
    renderer.setClearColor(0x040B18, 1);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(FOV, 1, 1, 2000);

    globeGroup = new THREE.Group();
    scene.add(globeGroup);

    var tex = new THREE.CanvasTexture(buildLandCanvas(state.texSize));
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.colorSpace = THREE.SRGBColorSpace;

    var sphere = new THREE.Mesh(
      new THREE.SphereGeometry(R, 96, 64),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    globeMesh = sphere;
    globeGroup.add(sphere);
    globeGroup.add(ribbonGroup);
    globeGroup.add(buildBorderLines());
    globeGroup.add(buildAdmin1Lines());
    globeGroup.add(buildDashLines());

    // 大气：贴着球体的一圈冷色细边 + 极淡的外侧辉光（不再是一大圈蓝光）
    var rim = new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.003, 96, 64),
      new THREE.ShaderMaterial({
        uniforms: {
          glowColor: { value: new THREE.Color(0x4FC3FF) },
          power: { value: 3.4 },
          intensity: { value: 0.55 }
        },
        vertexShader:
          'varying vec3 vNormal;' +
          'void main(){ vNormal = normalize(normalMatrix * normal);' +
          ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'uniform vec3 glowColor; uniform float power; uniform float intensity; varying vec3 vNormal;' +
          'void main(){ float d = clamp(dot(normalize(vNormal), vec3(0.0, 0.0, 1.0)), 0.0, 1.0);' +
          ' gl_FragColor = vec4(glowColor, pow(1.0 - d, power) * intensity); }',
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false
      })
    );
    scene.add(rim);

    var atmos = new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.05, 64, 48),
      new THREE.ShaderMaterial({
        uniforms: {
          glowColor: { value: new THREE.Color(0x2E8BFF) },
          power: { value: 4.2 },
          intensity: { value: 0.32 }
        },
        vertexShader:
          'varying vec3 vNormal;' +
          'void main(){ vNormal = normalize(normalMatrix * normal);' +
          ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'uniform vec3 glowColor; uniform float power; uniform float intensity; varying vec3 vNormal;' +
          'void main(){ float i = pow(clamp(0.72 - dot(normalize(vNormal), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), power);' +
          ' gl_FragColor = vec4(glowColor, i * intensity); }',
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false
      })
    );
    scene.add(atmos);

    resize();
    // 面板内容渲染后高度会变，必须监听尺寸变化重新计算画布与投影
    if (window.ResizeObserver) {
      new ResizeObserver(function () { resize(); }).observe(wrap);
    }
    bindGlobeEvents();
  }

  /* 上下文丢失期间不要去编译 shader（会得到一个无效程序并报错） */
  function glLost() {
    try { return !renderer || renderer.getContext().isContextLost(); } catch (e) { return true; }
  }

  /* shader 带（B 模式）启用时间戳：启动后先让 WebGL 上下文稳定下来，
   * 期间用 2D 单线（A 的画法）兜底，线条不会缺失 */
  var ribbonReadyAt = 0;
  function ribbonUsable() {
    return !glLost() && performance.now() >= ribbonReadyAt;
  }

  /* WebGL 上下文丢失后恢复：贴图与 shader 带都要重建 */
  function bindContextRecovery() {
    if (!renderer || !renderer.domElement) return;
    var el = renderer.domElement;
    el.addEventListener('webglcontextlost', function (e) { e.preventDefault(); }, false);
    el.addEventListener('webglcontextrestored', function () {
      ribbonReadyAt = performance.now() + 400;
      setTimeout(function () {
        applyTexSize(state.texSize);
        rebuildRibbons();
      }, 400);
    }, false);
  }

  function applyTexSize(size) {
    state.texSize = size;
    if (!globeMesh || !renderer) return;
    var old = globeMesh.material.map;
    var tex = new THREE.CanvasTexture(buildLandCanvas(size));
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.colorSpace = THREE.SRGBColorSpace;
    globeMesh.material.map = tex;
    globeMesh.material.needsUpdate = true;
    if (old) old.dispose();
  }

  function resize() {
    var wrap = document.getElementById('globeWrap');
    var rect = wrap.getBoundingClientRect();
    var w = Math.floor(rect.width), h = Math.floor(rect.height);
    if (w < 2 || h < 2) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    view.w = w; view.h = h; view.dpr = dpr;
    view.aspect = w / h;
    view.f = 1 / Math.tan(FOV * DEG / 2);

    if (renderer) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = view.aspect;
      camera.updateProjectionMatrix();
    }
    overlayCanvas.width = Math.floor(w * dpr);
    overlayCanvas.height = Math.floor(h * dpr);
  }

  /* ================================================================
   * 弧线与粒子
   * ================================================================ */

  var arcs = [];

  /* 连线越多传输点越稀：全连接（几十条线）时再收一档，保证线条本身还看得清 */
  var pScale = 1;

  function buildArcs() {
    arcs = [];
    var visCount = state.edges.filter(function (e) {
      var A = nodeByKey[e.a], B = nodeByKey[e.b];
      return A && B && isShown(A) && isShown(B) && A.geo.lat !== null && B.geo.lat !== null &&
        A.online && B.online && edgeInScope(e);
    }).length;
    pScale = Math.max(0.3, Math.min(1, 24 / Math.max(1, visCount)));
    state.edges.forEach(function (e) {
      var A = nodeByKey[e.a], B = nodeByKey[e.b];
      if (!A || !B || !isShown(A) || !isShown(B) || A.geo.lat === null || B.geo.lat === null ||
          !A.online || !B.online || !edgeInScope(e)) {
        arcs.push(null);
        return;
      }
      var va = latLonToVec(A.geo.lat, A.geo.lon, 1);
      var vb = latLonToVec(B.geo.lat, B.geo.lon, 1);
      var dot = Math.max(-1, Math.min(1, va.x * vb.x + va.y * vb.y + va.z * vb.z));
      var ang = Math.acos(dot);
      var mgmt = isMgmtEdge(e);
      // 「全部显示」时：管理线抬高弧顶并侧移，避免与同主机的 B1 线重叠
      var separate = state.scope === 'both' && mgmt;
      var h = R * (0.05 + 0.24 * (ang / Math.PI)) * (separate ? MGMT_HEIGHT : 1);

      // 大圆平面法向（用于侧移 / 双向分线）
      var nx = va.y * vb.z - va.z * vb.y;
      var ny = va.z * vb.x - va.x * vb.z;
      var nz = va.x * vb.y - va.y * vb.x;
      var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      var baseOff = separate ? MGMT_OFFSET : 0;

      var N = 56;
      var pts = [];
      var len = 0;
      // 同主机 B1–B2：两端地理坐标完全重合，这条边不画线（嵌套标记本身已经表达同主机关系）
      if (ang < 1e-3) { arcs.push(null); return; }
      for (var i = 0; i <= N; i++) {
        var t = i / N;
        var s0, s1;
        if (ang < 1e-5) { s0 = 1 - t; s1 = t; }
        else { s0 = Math.sin((1 - t) * ang) / Math.sin(ang); s1 = Math.sin(t * ang) / Math.sin(ang); }
        var r = R + h * Math.sin(Math.PI * t);
        var lat = baseOff * Math.sin(Math.PI * t);
        var p = {
          x: (va.x * s0 + vb.x * s1) * r + nx * lat,
          y: (va.y * s0 + vb.y * s1) * r + ny * lat,
          z: (va.z * s0 + vb.z * s1) * r + nz * lat
        };
        if (i > 0) {
          var q = pts[i - 1];
          len += Math.sqrt((p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y) + (p.z - q.z) * (p.z - q.z));
        }
        pts.push(p);
      }
      var km = greatCircleKm(A.geo.lat, A.geo.lon, B.geo.lat, B.geo.lon);
      var hasFlow = (e.rateAB !== null && e.rateAB !== undefined);
      var alive = A.online && B.online;      // 离线设备：不心跳、不出粒子、连线置灰

      // 双向分线：沿法向再各偏一点，得到去程 / 回程两条弧
      var ptsAB = pts, ptsBA = pts;
      if (state.split) {
        ptsAB = []; ptsBA = [];
        for (var j = 0; j < pts.length; j++) {
          var k2 = Math.sin(Math.PI * j / (pts.length - 1)) * 2.4;
          ptsAB.push({ x: pts[j].x + nx * k2, y: pts[j].y + ny * k2, z: pts[j].z + nz * k2 });
          ptsBA.push({ x: pts[j].x - nx * k2, y: pts[j].y - ny * k2, z: pts[j].z - nz * k2 });
        }
      }

      // 心跳脉冲走完整条弧所需时间：弧越长越慢，保持「慢慢的有规律」
      var beatDur = state.beat * Math.max(1, Math.min(3, 1 + len / R));

      arcs.push({
        edge: e, pts: pts, ptsAB: ptsAB, ptsBA: ptsBA, len: len, km: km, hasFlow: hasFlow, alive: alive,
        mgmt: mgmt,
        phase: (hashStr(e.a + e.b) % 1000) / 1000,
        beatDur: beatDur,
        dur: arcDuration(km, e.latency),      // 物理速度：一个数据块走完整条弧的动画时长
        particles: (hasFlow && alive) ? makeParticles(e) : null,
        ribbons: null
      });
    });
    rebuildRibbons();
  }

  /* ---------- 物理速度模型 ----------
   * 单向时延 = max(大圆距离 ÷ 光纤光速, 实测延迟 ÷ 2)
   *   光纤里光速约 2/3 c ≈ 20 万 km/s，即每 1000 km ≈ 5 ms
   *   实测延迟已含绕路、排队与设备开销，所以取两者较大者更接近真实
   * 真实值太快（跨洋约 150 ms 一闪而过），全屏统一慢放 state.slowmo 倍：
   * 同一屏里各条线的相对快慢仍按真实比例 —— 近的快、远的慢、延迟高的慢 */
  var C_FIBER_KMS = 200000;

  function oneWayMs(km, latencyMs) {
    return Math.max(km / C_FIBER_KMS * 1000, (latencyMs || 0) / 2);
  }

  function arcDuration(km, latencyMs) {
    return Math.max(0.3, Math.min(8, oneWayMs(km, latencyMs) * state.slowmo / 1000));
  }

  /* ---------- 传输点：块大小加权 ----------
   * 平均块大小 = 采样窗口内 Δ字节 ÷ Δ包数（peer -o json 的 conns[].stats 提供）
   * 拿不到包数时返回 null，渲染层按速率估算并在详情里标注 */
  function blockBytes(e, dir) {
    var rate = dir === 'AB' ? e.rateAB : e.rateBA;
    var pk = dir === 'AB' ? e.pktsAB : e.pktsBA;
    if (!rate || !pk) return null;
    return rate / pk;
  }

  function rateNorm(rate) {
    if (!rate || rate <= 0) return 0;
    var ref = 100e6;
    return Math.min(1, Math.log1p(rate) / Math.log1p(ref));
  }

  /* 每条线每个方向固定留 16 个槽位，实际画几个由屏幕像素长度 + LOD 档位决定 */
  var POOL = 16;

  function makeParticles(e) {
    var out = [];
    ['AB', 'BA'].forEach(function (dir) {
      var rate = dir === 'AB' ? e.rateAB : e.rateBA;
      if (!rate || rate < 1000) return;
      for (var i = 0; i < POOL; i++) {
        out.push({
          dir: dir, idx: i, t: (i + Math.random() * 0.6) / POOL, rate: rate,
          jit: 0.94 + Math.random() * 0.12,                      // 延迟抖动
          seed: (hashStr(e.a + e.b + dir + i) % 1000) / 1000,    // 丢包判定用的固定随机数
          dropAt: 0.2 + 0.6 * Math.random(), roll: Math.random(), dropped: false, dropT: 0
        });
      }
    });
    return out;
  }

  function linkStyle(e) {
    var id = e.type === 'relay' ? 'relay' : e.proto;
    for (var i = 0; i < LINK_TYPES.length; i++) {
      if (LINK_TYPES[i].id === id) return LINK_TYPES[i];
    }
    return LINK_TYPES[LINK_TYPES.length - 1];
  }

  /* 细节层线型：不可靠协议的丢包率把虚线缺口撑宽（可靠协议由重传兜住，不缺口） */
  function arcDash(arc, detailed) {
    var st = arcStyle(arc);
    if (!detailed || st.reliable || !arc.edge.loss || !st.dash) return st.dash;
    var d = st.dash.slice();
    d[1] = d[1] + Math.min(14, arc.edge.loss * 0.9);
    return d;
  }

  function arcStyle(arc) {
    return arc.alive ? linkStyle(arc.edge) : OFFLINE_STYLE;
  }

  /* ================================================================
   * 覆盖层绘制
   * ================================================================ */

  var FONT = null;
  function font() {
    if (!FONT) FONT = getComputedStyle(document.body).fontFamily;
    return FONT;
  }

  function screenPoints(src) {
    var out = new Array(src.length);
    for (var i = 0; i < src.length; i++) {
      var q = rotate(src[i]);
      if (occluded(q)) { out[i] = null; continue; }
      var p = project(q);
      out[i] = p ? { x: p.x, y: p.y, scale: p.scale } : null;
    }
    return out;
  }

  function screenLen(sp) {
    var s = 0;
    for (var i = 1; i < sp.length; i++) {
      if (sp[i] && sp[i - 1]) s += dist2(sp[i], sp[i - 1]);
    }
    return s;
  }

  function strokeScreen(g, sp) {
    g.beginPath();
    var started = false;
    for (var i = 0; i < sp.length; i++) {
      var s = sp[i];
      if (!s) { started = false; continue; }
      if (!started) { g.moveTo(s.x, s.y); started = true; }
      else g.lineTo(s.x, s.y);
    }
    g.stroke();
  }

  /* ---------- 波形工具 ---------- */

  function gauss(x, mu, sigma) {
    var d = (x - mu) / sigma;
    return Math.exp(-d * d);
  }

  // 归一化 ECG 波形（P-QRS-T），u ∈ [-1, 1]
  function ecg(u) {
    return 0.10 * gauss(u, -0.52, 0.11) +
      -0.16 * gauss(u, -0.14, 0.045) +
      1.00 * gauss(u, 0.00, 0.045) +
      -0.26 * gauss(u, 0.13, 0.05) +
      0.30 * gauss(u, 0.48, 0.13);
  }

  // 三角波（折线感），周期 1，值域 [-1, 1]
  function tri(x) {
    var f = x - Math.floor(x);
    return Math.abs(f * 2 - 1) * 2 - 1;
  }

  function dist2(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /* 把屏幕折线按遮挡断开成若干段，并累计屏幕弧长 */
  function buildChain(sp) {
    var runs = [], cur = null, s = 0, prev = null;
    for (var i = 0; i < sp.length; i++) {
      var p = sp[i];
      if (!p) { cur = null; prev = null; continue; }
      if (!cur) { cur = { pts: [], cum: [] }; runs.push(cur); }
      else if (prev) s += dist2(p, prev);
      cur.pts.push(p); cur.cum.push(s);
      prev = p;
    }
    return { runs: runs, total: s };
  }

  function chainAt(run, s) {
    var cum = run.cum, pts = run.pts;
    var j = 0;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    var seg = cum[j + 1] - cum[j] || 1;
    var f = Math.max(0, Math.min(1, (s - cum[j]) / seg));
    var p0 = pts[j], p1 = pts[j + 1];
    var tx = p1.x - p0.x, ty = p1.y - p0.y;
    var tl = Math.sqrt(tx * tx + ty * ty) || 1;
    return { x: p0.x + tx * f, y: p0.y + ty * f, nx: -ty / tl, ny: tx / tl };
  }

  /*
   * 画一条弧（始终只有一根线）。
   *   mode 'plain'  普通折线（外发光用）
   *   mode 'A'      线本体位移：脉冲经过处这根线自己鼓起来（心电图）
   *   mode 'C'      线不位移，只在脉冲处加亮加粗
   *   wave          双向实时波动的折线（心跳带用）
   */
  function strokeArcLine(g, sp, opt) {
    if (opt.mode === 'plain') { strokeScreen(g, sp); return; }
    var ch = buildChain(sp);
    if (!ch.runs.length) return;
    var total = ch.total;
    var W = Math.max(18, Math.min(78, total * 0.42));
    var amp = Math.min(22, Math.max(9, W * 0.30));
    var center = total * (opt.t0 || 0);
    var waveAmp = opt.wave ? (opt.waveAmp || Math.min(7, Math.max(3.5, total * 0.035))) : 0;
    var step = Math.max(0.8, W / 50);

    function offsetAt(s) {
      var off = 0;
      if (opt.beat) {
        var u = (s - center) / W;
        if (u > -1 && u < 1) off += ecg(u) * amp;
      }
      if (waveAmp) {
        var k = s / 14;
        off += waveAmp * 0.5 * (tri(k - opt.time * 2.6) + tri(k + opt.time * 2.6)) *
          (0.55 + 0.45 * Math.sin(opt.time * 1.7));
      }
      return off;
    }

    if (opt.mode === 'C') {
      g.globalAlpha = opt.alpha * 0.55;
      g.lineWidth = opt.width;
      strokeScreen(g, sp);
      if (!opt.beat) return;
      g.beginPath();
      for (var r0 = 0; r0 < ch.runs.length; r0++) {
        var run0 = ch.runs[r0];
        var s0 = run0.cum[0], s1 = run0.cum[run0.cum.length - 1];
        var from = Math.max(s0, center - W), to = Math.min(s1, center + W);
        if (to - from < 4) continue;
        for (var s = from; s <= to; s += step) {
          var q = chainAt(run0, s);
          if (s === from) g.moveTo(q.x, q.y); else g.lineTo(q.x, q.y);
        }
      }
      g.globalAlpha = Math.min(1, opt.alpha * 1.35);
      g.lineWidth = opt.width + 2.2;
      g.stroke();
      return;
    }

    g.beginPath();
    for (var r = 0; r < ch.runs.length; r++) {
      var run = ch.runs[r];
      var a = run.cum[0], b = run.cum[run.cum.length - 1];
      var first = true;
      for (var ss = a; ss <= b + 0.01; ss += step) {
        var sc = Math.min(b, ss);
        var p = chainAt(run, sc);
        var off = offsetAt(sc);
        var x = p.x + p.nx * off, y = p.y + p.ny * off;
        if (first) { g.moveTo(x, y); first = false; }
        else g.lineTo(x, y);
      }
    }
    g.stroke();
  }

  /* ---------- B 模式：逐像素 shader 带 ---------- */

  var RIBBON_VS = [
    'attribute float aSide; attribute float aU; attribute vec3 aDir;',
    'uniform vec2 uRes; uniform float uHalf;',
    'varying float vSide; varying float vU;',
    'void main(){',
    '  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '  vec4 clip2 = projectionMatrix * modelViewMatrix * vec4(position + aDir * 0.6, 1.0);',
    '  vec2 s1 = clip.xy / max(clip.w, 1e-4) * uRes * 0.5;',
    '  vec2 s2 = clip2.xy / max(clip2.w, 1e-4) * uRes * 0.5;',
    '  vec2 d = s2 - s1; float l = length(d);',
    '  vec2 n = l > 1e-4 ? vec2(-d.y, d.x) / l : vec2(0.0, 1.0);',
    '  clip.xy += n * aSide * uHalf / (uRes * 0.5) * clip.w;',
    '  gl_Position = clip;',
    '  vSide = aSide * uHalf; vU = aU;',
    '}'
  ].join('\n');

  var RIBBON_FS = [
    'uniform vec3 uColor; uniform float uAlpha; uniform float uLW;',
    'uniform float uAmp; uniform float uCenter; uniform float uWu;',
    'uniform float uBeat; uniform float uTime; uniform float uWave; uniform float uWaveAmp;',
    'uniform float uLenPx; uniform vec4 uDash;',
    'uniform float uGlowW; uniform float uGlowA;',
    'uniform float uSheath; uniform vec3 uSheathColor; uniform float uSheathAlpha;',
    'varying float vSide; varying float vU;',
    'float gauss(float x, float mu, float s){ float d = (x - mu) / s; return exp(-d * d); }',
    'float ecg(float u){ return 0.10 * gauss(u, -0.52, 0.11) - 0.16 * gauss(u, -0.14, 0.045) +',
    '  1.00 * gauss(u, 0.0, 0.045) - 0.26 * gauss(u, 0.13, 0.05) + 0.30 * gauss(u, 0.48, 0.13); }',
    'float tri(float x){ float f = fract(x); return abs(f * 2.0 - 1.0) * 2.0 - 1.0; }',
    'void main(){',
    '  float y = 0.0;',
    '  if (uBeat > 0.5) { float u = (vU - uCenter) / uWu; if (abs(u) < 1.0) y += ecg(u) * uAmp; }',
    '  if (uWave > 0.5) {',
    '    float k = vU * uLenPx / 14.0;',
    '    y += uWaveAmp * 0.5 * (tri(k - uTime * 2.6) + tri(k + uTime * 2.6)) * (0.55 + 0.45 * sin(uTime * 1.7));',
    '  }',
    '  float d = abs(vSide - y);',
    '  float core = 1.0 - smoothstep(uLW * 0.5 - 0.7, uLW * 0.5 + 0.7, d);',
    '  float glow = (1.0 - smoothstep(uLW * 0.5, uLW * 0.5 + uGlowW, d)) * uGlowA;',
    '  float per = uDash.x + uDash.y + uDash.z + uDash.w;',
    '  float on = 1.0;',
    '  if (per < 1e5) {',
    '    float m = mod(vU * uLenPx, per);',
    '    on = step(m, uDash.x) + step(uDash.x + uDash.y, m) * step(m, uDash.x + uDash.y + uDash.z);',
    '  }',
    '  float aCore = core * on;',
    '  float aGlow = glow * on;',
    '  // management sheath: continuous (ignores dash), cool white',
    '  float sh = uSheathAlpha * (1.0 - smoothstep(uLW * 0.5 + 1.2, uLW * 0.5 + 1.2 + uSheath, d));',
    '  float a = max(max(aCore, aGlow), sh);',
    '  if (a < 0.004) discard;',
    '  vec3 col = (uColor * aCore + uSheathColor * sh * (1.0 - aCore)) / max(a, 1e-4);',
    '  gl_FragColor = vec4(col, a * uAlpha);',
    '}'
  ].join('\n');

  function buildRibbonGeometry(pts) {
    var n = pts.length;
    var pos = new Float32Array(n * 2 * 3);
    var side = new Float32Array(n * 2);
    var u = new Float32Array(n * 2);
    var dir = new Float32Array(n * 2 * 3);
    var idx = [];
    for (var i = 0; i < n; i++) {
      var p = pts[i];
      var a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      var tx = b.x - a.x, ty = b.y - a.y, tz = b.z - a.z;
      var tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      for (var s = 0; s < 2; s++) {
        var k = i * 2 + s;
        pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z;
        side[k] = s === 0 ? -1 : 1;
        u[k] = i / (n - 1);
        dir[k * 3] = tx / tl; dir[k * 3 + 1] = ty / tl; dir[k * 3 + 2] = tz / tl;
      }
      if (i < n - 1) {
        var q = i * 2;
        idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
      }
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    geo.setAttribute('aU', new THREE.BufferAttribute(u, 1));
    geo.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
    geo.setIndex(idx);
    return geo;
  }

  function dashVec(dash) {
    if (!dash || !dash.length) return new THREE.Vector4(1e9, 0, 0, 0);
    return new THREE.Vector4(dash[0] || 0, dash[1] || 0, dash[2] || 0, dash[3] || 0);
  }

  function rebuildRibbons() {
    if (!ribbonGroup) return;
    while (ribbonGroup.children.length) {
      var m = ribbonGroup.children.pop();
      m.geometry.dispose();
      m.material.dispose();
    }
    arcs.forEach(function (arc) {
      if (!arc) return;
      var st = arcStyle(arc);
      var lines = state.split ? [arc.ptsAB, arc.ptsBA] : [arc.pts];
      arc.ribbons = lines.map(function (pts) {
        var mat = new THREE.ShaderMaterial({
          uniforms: {
            uRes: { value: new THREE.Vector2(1, 1) },
            uHalf: { value: 30 },
            uColor: { value: new THREE.Color(st.color) },
            uAlpha: { value: 1 },
            uLW: { value: 1.6 },
            uAmp: { value: 18 },
            uCenter: { value: 0 },
            uWu: { value: 0.1 },
            uBeat: { value: 1 },
            uTime: { value: 0 },
            uWave: { value: 0 },
            uWaveAmp: { value: 5 },
            uLenPx: { value: 100 },
            uDash: { value: dashVec(st.dash) },
            uGlowW: { value: 5.5 },
            uGlowA: { value: 0.20 },
            uSheath: { value: 0 },
            uSheathColor: { value: new THREE.Color(MGMT_SHEATH) },
            uSheathAlpha: { value: 0 }
          },
          vertexShader: RIBBON_VS,
          fragmentShader: RIBBON_FS,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide
        });
        var mesh = new THREE.Mesh(buildRibbonGeometry(pts), mat);
        mesh.frustumCulled = false;
        mesh.visible = false;
        ribbonGroup.add(mesh);
        return mesh;
      });
    });
  }

  function hideRibbons(arc) {
    if (!arc || !arc.ribbons) return;
    for (var i = 0; i < arc.ribbons.length; i++) arc.ribbons[i].visible = false;
  }

  function updateRibbons(arc, sp, alpha, width, t0, time, dash, auth) {
    if (!arc || !arc.ribbons) return;
    var st = arcStyle(arc);
    var lenPx = screenLen(sp);
    var W = Math.max(18, Math.min(78, lenPx * 0.42));
    var amp = Math.min(22, Math.max(9, W * 0.30));
    var waveAmp = Math.min(7, Math.max(3.5, lenPx * 0.035));
    var sheath = arc.mgmt ? MGMT_SHEATH_W : 0;
    var half = Math.max(amp, waveAmp) + width + 6 + sheath;
    for (var i = 0; i < arc.ribbons.length; i++) {
      var mesh = arc.ribbons[i];
      var u = mesh.material.uniforms;
      u.uRes.value.set(view.w, view.h);
      u.uHalf.value = half;
      u.uColor.value.set(st.color);
      u.uAlpha.value = alpha;
      u.uLW.value = width;
      u.uAmp.value = amp;
      u.uCenter.value = (i === 0 ? t0 : (t0 + 0.5) % 1);
      u.uWu.value = W / Math.max(1, lenPx);
      u.uBeat.value = arc.alive ? 1 : 0;
      u.uTime.value = time;
      u.uWave.value = 0;
      u.uWaveAmp.value = waveAmp;
      u.uLenPx.value = lenPx;
      u.uDash.value.copy(dashVec(dash === undefined ? st.dash : dash));
      // 基础层固定细辉光；细节层按协议校验 / 加密比重加厚
      u.uGlowW.value = auth >= 0 ? 3 + 9 * auth : 5.5;
      u.uGlowA.value = auth >= 0 ? 0.14 + 0.24 * auth : 0.20;
      u.uSheath.value = sheath;
      u.uSheathAlpha.value = arc.mgmt ? MGMT_SHEATH_A : 0;
      mesh.visible = alpha > 0.02;
    }
  }

  /* ---------- 节点重要性：潮汐扩散波 ---------- */

  /* 潮汐波面积随节点数自动收敛：只有几十个节点时才放开到 100% */
  function tideDensity() {
    var c = state.nodes.filter(isShown).length;
    return Math.max(0.35, Math.min(1, c / 30));
  }

  function drawTide(g, n, imp, alphaMul) {
    if (imp <= 0.02) return;
    var scale = state.tideScale * tideDensity();
    var rings = 1 + Math.round(imp * 3);              // 越重要圈数越多
    var thetaMax = (0.014 + 0.062 * imp) * scale;     // 扩散面积（角半径，弧度）
    var period = 5.4 - 1.8 * imp;                     // 越重要节奏越明显
    var base = latLonToVec(n.geo.lat, n.geo.lon, 1);
    var up = Math.abs(base.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    var e1 = {
      x: base.y * up.z - base.z * up.y,
      y: base.z * up.x - base.x * up.z,
      z: base.x * up.y - base.y * up.x
    };
    var l1 = Math.sqrt(e1.x * e1.x + e1.y * e1.y + e1.z * e1.z) || 1;
    e1.x /= l1; e1.y /= l1; e1.z /= l1;
    var e2 = {
      x: base.y * e1.z - base.z * e1.y,
      y: base.z * e1.x - base.x * e1.z,
      z: base.x * e1.y - base.y * e1.x
    };
    var SEG = 44;
    var seed = (hashStr(n.key) % 100) / 100;

    for (var r = 0; r < rings; r++) {
      var ph = ((state.t / period) + r / rings + seed) % 1;
      var ease = 1 - Math.pow(1 - ph, 2.2);
      var theta = thetaMax * (0.12 + 0.88 * ease);
      theta *= 1 + 0.09 * imp * Math.sin(state.t * 1.3 + r * 1.7);   // 潮汐起伏
      var a = Math.pow(1 - ph, 1.4) * (0.08 + 0.5 * imp) * alphaMul;
      if (a < 0.012) continue;

      g.beginPath();
      var started = false;
      var cs = Math.cos(theta), sn = Math.sin(theta);
      for (var s = 0; s <= SEG; s++) {
        var phi = s / SEG * Math.PI * 2;
        var cp = Math.cos(phi), sp2 = Math.sin(phi);
        var wx = base.x * cs + (e1.x * cp + e2.x * sp2) * sn;
        var wy = base.y * cs + (e1.y * cp + e2.y * sp2) * sn;
        var wz = base.z * cs + (e1.z * cp + e2.z * sp2) * sn;
        var q = rotate({ x: wx * R * 1.002, y: wy * R * 1.002, z: wz * R * 1.002 });
        if (occluded(q)) { started = false; continue; }
        var p = project(q);
        if (!p) { started = false; continue; }
        if (!started) { g.moveTo(p.x, p.y); started = true; }
        else g.lineTo(p.x, p.y);
      }
      g.strokeStyle = n.online ? '#00FFA8' : '#FF5C7A';
      g.lineWidth = 0.9 + 1.3 * imp;
      g.globalAlpha = a;
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  /* ---------- 标签避让 ---------- */

  var labelRects = [];
  function reserve(x, y, w, h) {
    for (var i = 0; i < labelRects.length; i++) {
      var r = labelRects[i];
      if (x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y) return false;
    }
    labelRects.push({ x: x, y: y, w: w, h: h });
    return true;
  }

  function labelLevels(dist) {
    if (dist > 3.2) return { country: 3, prov: 1, adm1: 0, place: 1 };
    if (dist > 2.5) return { country: 5, prov: 1, adm1: 0, place: 1 };
    if (dist > 2.0) return { country: 7, prov: 2, adm1: 2, place: 2 };
    if (dist > 1.65) return { country: 9, prov: 2, adm1: 2, place: 2 };
    return { country: 9, prov: 2, adm1: 6, place: 3 };
  }

  /* 字号层级：国家 > 省 > 市；透明度随缩放变化，越放大上级越淡 */
  function labelAlpha(dist) {
    var z = Math.max(0, Math.min(1, (3.4 - dist) / (3.4 - 1.45)));
    var near = Math.max(0, Math.min(1, (1.9 - dist) / 0.45));
    var mid = Math.max(0, Math.min(1, (2.5 - dist) / 0.6));
    return {
      country: 0.88 - 0.66 * z,
      prov: dist > 2.5 ? 0.12 : (0.12 + 0.56 * mid) * (1 - 0.45 * near),
      adm1: dist > 2.5 ? 0 : (0.14 + 0.42 * mid) * (1 - 0.4 * near),
      place: 0.34 + 0.56 * z
    };
  }

  function drawMapLabels(g) {
    var lv = labelLevels(state.dist);
    var la = labelAlpha(state.dist);
    g.textBaseline = 'middle';
    g.textAlign = 'left';

    // 国家（16px，最上层）
    if (DATA.countries && lv.country && la.country > 0.02) {
      g.font = '600 16px ' + font();
      for (var i = 0; i < DATA.countries.features.length; i++) {
        var co = DATA.countries.features[i];
        if (co.r > lv.country) continue;
        var q = rotate(latLonToVec(co.lat, co.lon, R * 1.001));
        if (occluded(q)) continue;
        var p = project(q);
        if (!p) continue;
        var txt = pickName(co.n);
        if (!txt) continue;
        var w = g.measureText(txt).width + 10;
        if (!reserve(p.x - w / 2, p.y - 10, w, 20)) continue;
        g.globalAlpha = la.country;
        g.fillStyle = '#7FB0E6';
        g.fillText(txt, p.x - w / 2 + 5, p.y);
      }
    }

    // 中国省级（13px）
    if (DATA.places && lv.prov && la.prov > 0.02) {
      g.font = '13px ' + font();
      for (var j = 0; j < DATA.places.features.length; j++) {
        var pv = DATA.places.features[j];
        if (pv.k !== 'cn_province' || pv.r > lv.prov) continue;
        var q2 = rotate(latLonToVec(pv.lat, pv.lon, R * 1.001));
        if (occluded(q2)) continue;
        var p2 = project(q2);
        if (!p2) continue;
        var t2 = pickName(pv.n);
        var w2 = g.measureText(t2).width + 8;
        if (!reserve(p2.x - w2 / 2, p2.y - 8, w2, 16)) continue;
        g.globalAlpha = la.prov;
        g.fillStyle = '#7FB2E8';
        g.fillText(t2, p2.x - w2 / 2 + 4, p2.y);
      }
    }

    // 美/加/俄/巴一级行政区（13px）
    if (DATA.admin1 && lv.adm1 && la.adm1 > 0.02) {
      g.font = '13px ' + font();
      for (var a = 0; a < DATA.admin1.features.length; a++) {
        var ad = DATA.admin1.features[a];
        if (ad.r > lv.adm1) continue;
        var q3 = rotate(latLonToVec(ad.lat, ad.lon, R * 1.001));
        if (occluded(q3)) continue;
        var p3 = project(q3);
        if (!p3) continue;
        var t3 = pickName(ad.n);
        var w3 = g.measureText(t3).width + 6;
        if (!reserve(p3.x - w3 / 2, p3.y - 8, w3, 16)) continue;
        g.globalAlpha = la.adm1;
        g.fillStyle = '#6C97C8';
        g.fillText(t3, p3.x - w3 / 2 + 3, p3.y);
      }
    }

    // 城市点位（11px，最下层）
    if (DATA.places && lv.place) {
      g.font = '11px ' + font();
      for (var c = 0; c < DATA.places.features.length; c++) {
        var pl = DATA.places.features[c];
        if (pl.k === 'cn_province' || pl.r > lv.place) continue;
        var q4 = rotate(latLonToVec(pl.lat, pl.lon, R * 1.001));
        if (occluded(q4)) continue;
        var p4 = project(q4);
        if (!p4) continue;
        var t4 = pickName(pl.n);
        if (!t4) continue;
        var w4 = g.measureText(t4).width + 12;
        if (!reserve(p4.x, p4.y - 7, w4, 14)) continue;
        g.globalAlpha = la.place;
        g.fillStyle = pl.k === 'cn_city' ? '#58B6F0' : '#4E86C6';
        g.beginPath(); g.arc(p4.x, p4.y, 1.6, 0, Math.PI * 2); g.fill();
        g.fillStyle = pl.k === 'cn_city' ? '#8FD0F5' : '#7FA8D9';
        g.fillText(t4, p4.x + 6, p4.y);
      }
    }
    g.globalAlpha = 1;
  }

  /* ================================================================
   * 缩放层级（LOD）—— 一切清晰度以「聚焦位置」为准
   *   标尺：聚焦处每度多少像素（即 HUD 的 zoom%）
   *   传输点间距按屏幕像素算，缩小地球后线上的点自然变稀，不会糊成一条亮带
   * ================================================================ */

  var LOD = [
    { maxP: 3,  gapPx: 28, node: 0.70, pAlpha: 0.60, tail: false, name: false, sub: false, detail: false },
    { maxP: 6,  gapPx: 22, node: 0.85, pAlpha: 0.75, tail: false, name: true,  sub: false, detail: false },
    { maxP: 10, gapPx: 16, node: 1.00, pAlpha: 0.90, tail: true,  name: true,  sub: false, detail: true },
    { maxP: 16, gapPx: 12, node: 1.15, pAlpha: 1.00, tail: true,  name: true,  sub: true,  detail: true }
  ];

  function zoomPct() { return 3.0 / state.dist * 100; }

  function lodTier() {
    var z = zoomPct();
    return z < 130 ? 0 : (z < 180 ? 1 : (z < 260 ? 2 : 3));
  }

  /* 聚焦处（屏幕中心正对的那一点）的透视缩放，作为「清晰度 1.0」的基准 */
  function focusScale() {
    return view.f * view.h * 0.5 / Math.max(1, state.dist * R - R);
  }

  /* 元素相对聚焦处的细节度：屏幕中心 1.0，靠近球体边缘降到 0.5 */
  function detailOf(scale) {
    return Math.max(0.5, Math.min(1.3, scale / focusScale()));
  }

  /* 范围开关下，这个节点还有没有属于当前范围的连线 */
  function nodeInScope(n) {
    if (state.scope === 'both') return true;
    return state.edges.some(function (e) {
      if (e.a !== n.key && e.b !== n.key) return false;
      if (!edgeInScope(e)) return false;
      var A = nodeByKey[e.a], B = nodeByKey[e.b];
      return !!(A && B && A.online && B.online);
    });
  }

  /* 屏幕折线上按参数取点（含切向），pts 在参数上等距 */
  function chainPoint(sp, t) {
    var n = sp.length - 1;
    if (n < 1) return null;
    var idx = Math.max(0, Math.min(n - 0.0001, t * n));
    var i0 = Math.floor(idx), i1 = Math.min(n, i0 + 1);
    var a = sp[i0], b = sp[i1];
    if (!a || !b) return null;
    var f = idx - i0;
    var dx = b.x - a.x, dy = b.y - a.y;
    var dl = Math.sqrt(dx * dx + dy * dy) || 1;
    return { x: a.x + dx * f, y: a.y + dy * f, tx: dx / dl, ty: dy / dl };
  }

  /* 传输点大小 = 实际收发块大小加权（1400B 为参考），平方根压缩 + 上下限夹紧 */
  function particleSize(block, detail) {
    var b = block || state.blockRef;
    var s = 1.6 * Math.sqrt(b / state.blockRef);
    return Math.max(1.2, Math.min(4.5, s)) * Math.max(0.8, Math.min(1.2, detail));
  }

  /* 块大小 → 形状：0 圆点 / 1 短胶囊 / 2 长胶囊 */
  function particleShape(block) {
    var b = block || state.blockRef;
    return b < 900 ? 0 : (b < 1600 ? 1 : 2);
  }

  /* ---------- 到达涟漪 ---------- */
  var ripples = [];
  var rippleLast = {};
  function spawnRipple(key) {
    // 同一个节点 0.3 秒内只打一圈，避免涟漪叠成一坨
    var last = rippleLast[key];
    if (last !== undefined && state.t - last < 0.3) return;
    rippleLast[key] = state.t;
    if (ripples.length > 60) ripples.shift();
    ripples.push({ key: key, t0: state.t });
  }

  /* ---------- 细节层：方向箭头 + 单向时发送端加粗 ---------- */
  function drawEdgeDetail(g, arc, spMain, spBack, st, e, alpha) {
    var ab = e.rateAB > 1000, ba = e.rateBA > 1000;
    if (!ab && !ba) return;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    var marks = [0.34, 0.66];
    for (var m = 0; m < marks.length; m++) {
      var q = chainPoint(spMain, marks[m]);
      if (!q) continue;
      var dirs = [];
      if (ab) dirs.push({ s: 1, c: DIR_COLORS.AB });
      if (ba) dirs.push({ s: -1, c: DIR_COLORS.BA });
      for (var d = 0; d < dirs.length; d++) {
        var s = dirs[d].s;
        var off = dirs.length > 1 ? (d === 0 ? -3.2 : 3.2) : 0;   // 双向时两个箭头错开
        var x = q.x - q.ty * off, y = q.y + q.tx * off;
        var ax = q.tx * s, ay = q.ty * s;
        g.strokeStyle = dirs[d].c;
        g.lineWidth = 1.5;
        g.globalAlpha = Math.min(1, alpha * 1.1);
        g.beginPath();
        g.moveTo(x - ax * 4 - ay * 3.4, y - ay * 4 + ax * 3.4);
        g.lineTo(x + ax * 2, y + ay * 2);
        g.lineTo(x - ax * 4 + ay * 3.4, y - ay * 4 - ax * 3.4);
        g.stroke();
      }
    }
    // 单向：发送端加粗一段
    if (ab !== ba) {
      var src = ab ? spMain : (spBack || spMain);
      var from = ab ? 0 : 0.86, to = ab ? 0.14 : 1;
      g.strokeStyle = st.color;
      g.lineWidth = 3.2;
      g.globalAlpha = Math.min(1, alpha * 0.9);
      g.beginPath();
      var started = false;
      for (var i = 0; i < src.length; i++) {
        var t = i / (src.length - 1);
        if (t < from || t > to || !src[i]) { started = false; continue; }
        if (!started) { g.moveTo(src[i].x, src[i].y); started = true; }
        else g.lineTo(src[i].x, src[i].y);
      }
      g.stroke();
    }
  }

  /* ================================================================
   * 传输律动
   *   comet  彗星拖尾      —— 方向感最强，默认
   *   runner 流光段        —— 一段变亮变粗的线沿弧滑行，段长 ∝ 块大小
   *   train  数据包队列    —— 等间距胶囊，长度 ∝ 块大小
   *   ants   流动虚线      —— 整条线虚线相位朝接收端流动，最不遮挡
   * 折线心跳不在这里：传输线上只有数据点，折线心跳画在地球下方的心跳带里（drawBeatStrip）
   * 速度统一走物理模型：arc.dur = 单向时延 × 慢放倍率
   * ================================================================ */
  function drawRhythm(g, arc, spMain, spBack, st, e, L, detail, lenPx, dt, sel) {
    var mode = state.rhythm;
    var pm = state.particleMode;
    var diff = pm === 'solid-diff' || pm === 'ring-diff';
    var hollow = pm === 'ring-same' || pm === 'ring-diff';
    var warn = e.latency > 200 || e.loss > 5;
    var base = diff ? null : (warn ? '#F59E0B' : st.color);
    var pxPerSec = lenPx / arc.dur;

    if (mode === 'ants') {
      ['AB', 'BA'].forEach(function (dir) {
        var rate = dir === 'AB' ? e.rateAB : e.rateBA;
        if (!rate || rate < 1000) return;
        var src = dir === 'AB' ? spMain : (spBack || spMain);
        g.strokeStyle = base || DIR_COLORS[dir];
        g.lineWidth = 1.8;
        g.lineCap = 'round';
        g.setLineDash([8, 10]);
        // 两个方向错开半个周期，去程 / 回程不会叠在同一段上
        g.lineDashOffset = (dir === 'AB' ? -1 : 1) * state.t * pxPerSec + (dir === 'BA' ? 9 : 0);
        g.globalAlpha = 0.75 * L.pAlpha;
        strokeScreen(g, src);
      });
      g.setLineDash([]);
      g.lineDashOffset = 0;
      g.globalAlpha = 1;
      return;
    }

    // 槽位数：屏幕像素长度 ÷ 最小间距，再按档位上限与连线总数收敛
    var n = Math.max(1, Math.min(L.maxP, Math.floor(lenPx / L.gapPx)));
    n = Math.max(1, Math.round(n * pScale));
    var tailOn = L.tail && detail >= 0.8;

    for (var pi = 0; pi < arc.particles.length; pi++) {
      var pt = arc.particles[pi];
      if (pt.idx >= n) continue;

      pt.t += dt / (arc.dur * pt.jit);
      if (pt.t >= 1) {
        pt.t -= 1;
        pt.dropped = false;
        pt.dropAt = 0.2 + 0.6 * Math.random();
        pt.roll = Math.random();
        if (state.ripple) spawnRipple(pt.dir === 'AB' ? e.b : e.a);
      }
      // 不可靠协议：按丢包率概率让这个点中途熄灭
      if (!st.reliable && e.loss > 0 && !pt.dropped && pt.t > pt.dropAt) {
        if (pt.roll < e.loss / 100) { pt.dropped = true; pt.dropT = state.t; }
        else pt.dropAt = 2;
      }

      var tt = pt.dir === 'AB' ? pt.t : 1 - pt.t;
      var src2 = pt.dir === 'AB' ? spMain : (spBack || spMain);
      var q = chainPoint(src2, tt);
      if (!q) continue;
      var sgn = pt.dir === 'AB' ? 1 : -1;
      var blk = blockBytes(e, pt.dir);
      var size = particleSize(blk, detail);
      var shape = particleShape(blk);
      var col = base || DIR_COLORS[pt.dir];
      var a = (0.55 + 0.45 * rateNorm(pt.rate)) * L.pAlpha * (sel ? 1 : 0.9);
      if (pt.dropped) a *= Math.max(0, 1 - (state.t - pt.dropT) / 0.4);
      if (a < 0.02) continue;

      if (mode === 'runner') {
        var segPx = Math.max(10, size * 6);
        var segT = segPx / Math.max(1, lenPx);
        g.strokeStyle = col;
        g.lineCap = 'round';
        g.lineWidth = Math.max(2.2, size * 1.1);
        g.globalAlpha = Math.min(1, a * 1.1);
        g.beginPath();
        var st0 = false;
        for (var k2 = 0; k2 <= 6; k2++) {
          var tk = tt - sgn * segT * (k2 / 6);
          if (tk < 0 || tk > 1) { st0 = false; continue; }
          var qk = chainPoint(src2, tk);
          if (!qk) { st0 = false; continue; }
          if (!st0) { g.moveTo(qk.x, qk.y); st0 = true; }
          else g.lineTo(qk.x, qk.y);
        }
        g.stroke();
        continue;
      }

      if (mode === 'train') {
        var len2 = shape === 0 ? 0 : size * (shape === 1 ? 2.2 : 3.4);
        g.globalAlpha = a;
        if (len2 === 0) {
          g.fillStyle = col;
          g.beginPath(); g.arc(q.x, q.y, size, 0, Math.PI * 2); g.fill();
        } else {
          g.strokeStyle = col;
          g.lineCap = 'round';
          g.lineWidth = size * 1.7;
          g.beginPath();
          g.moveTo(q.x - q.tx * len2 / 2, q.y - q.ty * len2 / 2);
          g.lineTo(q.x + q.tx * len2 / 2, q.y + q.ty * len2 / 2);
          g.stroke();
        }
        continue;
      }

      // comet：彗星拖尾
      if (tailOn) {
        var tailPx = 16 + 24 * rateNorm(pt.rate);
        var stepT = (tailPx / Math.max(1, lenPx)) / 6;
        for (var b2 = 6; b2 >= 1; b2--) {
          var tb = tt - sgn * stepT * b2;
          if (tb < 0 || tb > 1) continue;
          var qb = chainPoint(src2, tb);
          if (!qb) continue;
          g.globalAlpha = a * (1 - b2 / 7) * 0.75;
          g.fillStyle = col;
          g.beginPath(); g.arc(qb.x, qb.y, size * (1 - b2 * 0.11), 0, Math.PI * 2); g.fill();
        }
      }
      g.globalAlpha = a;
      if (hollow && pt.dir === 'BA') {
        g.strokeStyle = col;
        g.lineWidth = 1.3;
        g.beginPath(); g.arc(q.x, q.y, size + 0.4, 0, Math.PI * 2); g.stroke();
      } else if (shape === 0) {
        g.fillStyle = col;
        g.beginPath(); g.arc(q.x, q.y, size, 0, Math.PI * 2); g.fill();
      } else {
        var l3 = size * (shape === 1 ? 2.2 : 3.4);
        g.strokeStyle = col;
        g.lineCap = 'round';
        g.lineWidth = size * 1.7;
        g.beginPath();
        g.moveTo(q.x - q.tx * l3 / 2, q.y - q.ty * l3 / 2);
        g.lineTo(q.x + q.tx * l3 / 2, q.y + q.ty * l3 / 2);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  /* ================================================================
   * 地球下方心跳带
   *   传输线上只有数据点；心跳单独画在地球下面，每对节点一条很淡的折线波动，
   *   与地球上的传输线一一对应（同一批 arcs，同一范围 / 同一隐藏类型）。
   *   选中或悬停某节点时只显示与它相关的那些条。
   * ================================================================ */
  var beatCanvas = null, bctx = null;
  var beatSig = '';

  function beatRows(arcList) {
    var sel = state.selected, hov = state.hover;
    var focus = sel || hov;
    var rows = [];
    for (var i = 0; i < arcList.length; i++) {
      var arc = arcList[i];
      if (!arc || !arc.alive) continue;
      var st = arcStyle(arc);
      if (state.hiddenTypes[st.id]) continue;
      var e = arc.edge;
      rows.push({
        arc: arc, e: e, st: st,
        rel: !!focus && (e.a === focus || e.b === focus),
        rate: Math.max(e.rateAB || 0, e.rateBA || 0)
      });
    }
    if (focus) rows = rows.filter(function (r) { return r.rel; });
    rows.sort(function (x, y) { return y.rate - x.rate; });
    return rows;
  }

  function fitText(g, txt, maxW) {
    if (g.measureText(txt).width <= maxW) return txt;
    var t = txt;
    while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }

  function drawBeatStrip() {
    var box = document.getElementById('beatStrip');
    if (!box) return;
    if (!beatCanvas) {
      beatCanvas = document.getElementById('beatCv');
      if (!beatCanvas) return;
      bctx = beatCanvas.getContext('2d');
    }
    if (!state.beatStrip || state.beatFold) {
      if (beatCanvas.style.display !== 'none') beatCanvas.style.display = 'none';
      return;
    }
    if (beatCanvas.style.display === 'none') beatCanvas.style.display = '';

    var rect = beatCanvas.getBoundingClientRect();
    var w = Math.floor(rect.width), h = Math.floor(rect.height);
    if (w < 40 || h < 12) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (beatCanvas.width !== Math.floor(w * dpr) || beatCanvas.height !== Math.floor(h * dpr)) {
      beatCanvas.width = Math.floor(w * dpr);
      beatCanvas.height = Math.floor(h * dpr);
    }

    var g = bctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    var rows = beatRows(arcs);
    var rowH = 15, padX = 4;
    var perCol = Math.max(1, Math.floor(h / rowH));
    // 列数按可用宽度定：每列至少留 200px，保证「A ⇄ B」标签和波动都看得清
    var cols = Math.max(1, Math.min(4, Math.floor((w - padX * 2) / 200)));
    cols = Math.min(cols, Math.max(1, Math.ceil(rows.length / perCol)));
    var cap = perCol * cols;
    var shown = Math.min(rows.length, cap);
    var colW = (w - padX * 2) / cols;
    var labelW = Math.max(70, colW - 84);

    g.font = '10px ' + font();
    g.textBaseline = 'middle';
    g.textAlign = 'left';

    for (var r = 0; r < shown; r++) {
      var it = rows[r];
      var c = Math.floor(r / perCol), ri = r % perCol;
      var cx = padX + c * colW, cy = ri * rowH + rowH / 2;
      var A = nodeByKey[it.e.a], B = nodeByKey[it.e.b];
      var name = (A ? dispName(A) : it.e.a) + ' ⇄ ' + (B ? dispName(B) : it.e.b);

      g.fillStyle = 'rgba(124, 165, 208, 0.72)';
      g.fillText(fitText(g, name, labelW - 6), cx, cy);

      // 很淡、很低的折线波动（之前 WS 那种双向实时波动）
      var x0 = cx + labelW, x1 = cx + colW - 8;
      if (x1 - x0 < 12) continue;
      var t = state.t + it.arc.phase * 7;
      var amp = 2.6;
      g.strokeStyle = it.st.color;
      g.lineWidth = 1;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.globalAlpha = 0.30;
      g.beginPath();
      for (var x = x0; x <= x1; x += 2) {
        var k = (x - x0) / 14;
        var off = amp * 0.5 * (tri(k - t * 2.6) + tri(k + t * 2.6)) *
          (0.55 + 0.45 * Math.sin(t * 1.7));
        if (x === x0) g.moveTo(x, cy + off); else g.lineTo(x, cy + off);
      }
      g.stroke();
      g.globalAlpha = 1;
    }

    // 顶部计数（只在内容变化时写 DOM）
    var sub = document.getElementById('beatSub');
    if (sub) {
      var sig = shown + '/' + rows.length + '|' + lang() + '|' + (state.selected || '') + '|' + (state.hover || '');
      if (sig !== beatSig) {
        beatSig = sig;
        sub.textContent = rows.length
          ? T('beat.count', { n: shown, m: rows.length })
          : T('beat.empty');
      }
    }
  }

  /* ================================================================
   * 接入后端实时数据
   *   /api/snapshot 与 WebSocket 推来的快照结构与演示数据一致，
   *   所以渲染层不用改，只需要把数据灌进 state。
   *   拓扑没变时原地更新（不重建弧与 ribbon），保证 1s 一帧也不闪。
   * ================================================================ */
  var liveMode = false;

  function setLive(on) { liveMode = !!on; }

  function edgeKeyOf(e) {
    if (e.key) return e.key;
    var a = e.a, b = e.b;
    if (a > b) { var t = a; a = b; b = t; }
    return a + '~' + b;
  }

  function liveSignature(snap) {
    var parts = [snap.network || ''];
    snap.nodes.forEach(function (n) {
      var g = n.geo || {};
      parts.push(n.key + (n.online ? '1' : '0') +
        (g.lat === null || g.lat === undefined ? '-' : g.lat + ',' + g.lon));
    });
    snap.edges.forEach(function (e) { parts.push(edgeKeyOf(e)); });
    return parts.join('|');
  }

  function copyLiveNode(o, n) {
    o.hostname = n.hostname; o.ipv4 = n.ipv4; o.version = n.version;
    o.nat = n.nat; o.publicIps = n.publicIps || []; o.ports = n.ports || [];
    o.listeners = n.listeners || []; o.online = !!n.online;
    o.enhanced = !!n.enhanced; o.self = !!n.self; o.role = n.role || 'normal';
    o.host = n.host || null;
    o.geo = n.geo || { source: 'unknown', lat: null, lon: null, city: null };
    o.alias = n.alias || ''; o.hidden = !!n.hidden; o.excluded = !!n.excluded;
  }

  function copyLiveEdge(o, e) {
    o.type = e.type; o.proto = e.proto;
    o.latency = e.latency || 0; o.loss = e.loss || 0;
    o.rateAB = e.rateAB === undefined ? null : e.rateAB;
    o.rateBA = e.rateBA === undefined ? null : e.rateBA;
    o.pktsAB = e.pktsAB === undefined ? null : e.pktsAB;
    o.pktsBA = e.pktsBA === undefined ? null : e.pktsBA;
    o.blockAB = e.blockAB === undefined ? null : e.blockAB;
    o.blockBA = e.blockBA === undefined ? null : e.blockBA;
    o.srcs = e.srcs || [];
    o.mismatch = !!e.mismatch;
    o.hasFlow = !!e.hasFlow;
  }

  function rebuildCoLoc() {
    var groups = {};
    state.nodes.forEach(function (n) {
      var k = n.host || n.key;
      (groups[k] = groups[k] || []).push(n.key);
    });
    coloc = {};
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.length < 2) return;
      g.forEach(function (key) {
        coloc[key] = { others: g.filter(function (o) { return o !== key; }) };
      });
    });
  }

  function applyLive(snap) {
    if (!snap || !snap.nodes || !snap.edges) return;
    state.liveSource = snap.source || null;
    var sig = liveSignature(snap);
    var topologyChanged = sig !== state.liveSig;
    state.liveSig = sig;
    if (snap.network) state.net = snap.network;

    if (topologyChanged) {
      state.nodes = snap.nodes.map(function (n) {
        var o = {};
        o.key = n.key;
        copyLiveNode(o, n);
        o.imp = 0;
        return o;
      });
      state.edges = snap.edges.map(function (e) {
        var o = { a: e.a, b: e.b, key: edgeKeyOf(e) };
        copyLiveEdge(o, e);
        return o;
      });
      nodeByKey = {};
      state.nodes.forEach(function (n) { nodeByKey[n.key] = n; });
      rebuildCoLoc();
      computeImportance();
      if (state.selected && !nodeByKey[state.selected]) state.selected = null;
      buildArcs();
      renderAll();
      return;
    }

    // 拓扑没变：原地更新对象，arcs / nodeByKey 里的引用都还有效
    snap.nodes.forEach(function (n) {
      var o = nodeByKey[n.key];
      if (o) copyLiveNode(o, n);
    });
    var old = {};
    state.edges.forEach(function (e) { old[edgeKeyOf(e)] = e; });
    snap.edges.forEach(function (ne) {
      var oe = old[edgeKeyOf(ne)];
      if (oe) copyLiveEdge(oe, ne);
    });
    arcs.forEach(function (a) {
      if (!a) return;
      a.dur = arcDuration(a.km, a.edge.latency);
      if (!a.particles) return;
      a.particles.forEach(function (pt) {
        pt.rate = pt.dir === 'AB' ? a.edge.rateAB : a.edge.rateBA;
      });
    });
    // 流量 / 延迟变了，重要性也要跟着重算（拓扑没变时容易漏掉这一步）
    computeImportance();
    renderMetrics();
    renderNodeList();
    renderStatus();
    if (state.selected) renderDetail();
    else renderDetail();
  }

  function drawOverlay() {
    var g = octx;
    var dpr = view.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, view.w, view.h);

    var sel = state.selected;
    var beatT = state.t / state.beat;
    var tier = lodTier();
    var L = LOD[tier];
    var dt = state.dt || 1 / 60;
    labelRects = [];

    // ---------- 节点屏幕位置（先算好，标签避让要用） ----------
    var screenNodes = [];
    for (var ni = 0; ni < state.nodes.length; ni++) {
      var nn = state.nodes[ni];
      if (!isShown(nn) || nn.geo.lat === null) continue;
      var nq0 = rotate(latLonToVec(nn.geo.lat, nn.geo.lon, R * 1.003));
      if (occluded(nq0)) continue;
      var np0 = project(nq0);
      if (!np0 || !isFinite(np0.x) || !isFinite(np0.y)) continue;
      var named = L.name || sel === nn.key || state.hover === nn.key;
      screenNodes.push({ node: nn, p: np0, named: named, inScope: nodeInScope(nn) });
      // 标签避让：只有会显示名字的层级才占位，全球档把位置让给城市地名
      if (named) reserve(np0.x, np0.y - 9, 80, 18);
      else reserve(np0.x - 4, np0.y - 4, 8, 8);
    }
    // 管理节点先画（在下面当底座），普通节点后画（盖在它正上方）—— 同主机 B1/B2 同心嵌套
    screenNodes.sort(function (x, y) {
      return (y.node.role === 'mgmt' ? 1 : 0) - (x.node.role === 'mgmt' ? 1 : 0);
    });

    var snMap = {};
    var nodeR = {};
    screenNodes.forEach(function (sn) { snMap[sn.node.key] = sn.p; });

    // ---------- 连线 ----------
    for (var i = 0; i < arcs.length; i++) {
      var arc = arcs[i];
      if (!arc) continue;
      var e = arc.edge;
      var st = arcStyle(arc);
      if (state.hiddenTypes[st.id]) { hideRibbons(arc); continue; }

      var related = !sel || e.a === sel || e.b === sel;
      var alpha = related ? (sel ? 1.0 : 0.6) : 0.05;
      var width = related && sel ? 1.8 : 1.1;
      if (arc.hasFlow) {
        var rn = Math.max(rateNorm(e.rateAB), rateNorm(e.rateBA));
        width = 1 + 2 * rn;
      }

      var srcMain = state.split ? arc.ptsAB : arc.pts;
      var spMain = screenPoints(srcMain);
      var spBack = state.split ? screenPoints(arc.ptsBA) : null;
      var lenPx = screenLen(spMain);
      var mid = spMain[Math.floor(spMain.length / 2)];
      var detail = mid ? detailOf(mid.scale) : 1;
      width *= Math.max(0.75, Math.min(1.15, detail));

      // 细节层：放大到「国家」档以上，或这条边与当前选中的节点相关
      var detailed = L.detail || (sel && related);
      var dash = arcDash(arc, detailed);

      var pulse = 0.5 + 0.5 * Math.sin(2 * Math.PI * (beatT + arc.phase));
      var beatAlpha = arc.alive ? (0.72 + 0.28 * pulse) : 0.8;
      var finalAlpha = alpha * beatAlpha;
      var t0 = ((state.t / arc.beatDur) + arc.phase) % 1;

      var useRibbon = state.heartMode === 'B' && ribbonUsable();
      if (useRibbon) {
        // 线条完全交给 shader 带绘制（单线，逐像素波形）
        updateRibbons(arc, spMain, finalAlpha, width + 0.6, t0, state.t, dash, detailed ? st.auth : -1);
      } else {
        hideRibbons(arc);
        g.lineCap = 'round';
        g.lineJoin = 'round';
        // 管理线护套（连续，不受虚线影响）
        if (arc.mgmt) {
          g.strokeStyle = MGMT_SHEATH;
          g.setLineDash([]);
          g.lineWidth = width + MGMT_SHEATH_W;
          g.globalAlpha = finalAlpha * MGMT_SHEATH_A;
          strokeArcLine(g, spMain, { mode: 'plain' });
          if (spBack) strokeArcLine(g, spBack, { mode: 'plain' });
        }
        g.strokeStyle = st.color;
        g.setLineDash(dash || []);
        // 外发光：基础层固定细辉光；细节层按协议校验 / 加密比重加厚
        g.lineWidth = detailed ? width + 3 + 9 * st.auth : width + 5;
        g.globalAlpha = finalAlpha * (detailed ? 0.14 + 0.24 * st.auth : 0.16);
        strokeArcLine(g, spMain, { mode: 'plain' });
        if (spBack) strokeArcLine(g, spBack, { mode: 'plain' });
        // 主线（单线：位移或亮度脉冲都作用在这同一根线上）
        g.lineWidth = width;
        g.globalAlpha = finalAlpha;
        strokeArcLine(g, spMain, {
          mode: state.heartMode === 'C' ? 'C' : 'A',
          t0: t0, beat: arc.alive, wave: false,
          time: state.t, alpha: finalAlpha, width: width
        });
        if (spBack) {
          strokeArcLine(g, spBack, {
            mode: state.heartMode === 'C' ? 'C' : 'A',
            t0: (t0 + 0.5) % 1, beat: arc.alive, wave: false,
            time: state.t + 0.7, alpha: finalAlpha, width: width
          });
        }
        g.setLineDash([]);
      }
      g.globalAlpha = 1;

      // 细节层：方向箭头 + 单向时发送端加粗
      if (detailed && arc.hasFlow && lenPx > 40) {
        drawEdgeDetail(g, arc, spMain, spBack, st, e, finalAlpha);
        g.globalAlpha = 1;
      }

      // ---------- 传输律动 ----------
      if (related && arc.particles && arc.particles.length && state.rhythm !== 'off') {
        drawRhythm(g, arc, spMain, spBack, st, e, L, detail, lenPx, dt, sel);
        g.globalAlpha = 1;
      }
    }

    // ---------- 地图标注 ----------
    drawMapLabels(g);

    // ---------- 节点 ----------
    state.screenNodes = [];
    for (var k = 0; k < screenNodes.length; k++) {
      var sn = screenNodes[k];
      var n = sn.node;
      var np = sn.p;

      var isSel = sel === n.key;
      var isHover = state.hover === n.key;
      var dimSel = sel && !isSel && !state.edges.some(function (ed) {
        return (ed.a === sel && ed.b === n.key) || (ed.b === sel && ed.a === n.key);
      });
      // 无关节点淡出（不隐藏）：范围外 0.28、选中无关 0.22；悬停 / 选中恢复 1.0
      var a2 = 1;
      if (!sn.inScope) a2 = 0.28;
      if (dimSel) a2 = Math.min(a2, 0.22);
      if (isHover || isSel) a2 = 1;
      var imp = n.imp || 0;

      var r = (isSel ? 7 : 5.5) * L.node * Math.max(0.75, Math.min(1.5, np.scale / 1.1));
      var isMgmt = n.role === 'mgmt';
      var rBase = isMgmt ? r * 1.8 : 0;
      var co = coloc[n.key];
      var partner = !!(co && co.others.filter(function (k2) { return !!snMap[k2]; }).length);

      // 潮汐扩散波：同主机的两个同心波会糊在一起，默认只画管理节点那一层
      if (isMgmt || !co || isSel || isHover) drawTide(g, n, imp, a2);

      g.globalAlpha = a2;
      // 节点光晕
      var halo = g.createRadialGradient(np.x, np.y, 0, np.x, np.y, r * 3.4);
      halo.addColorStop(0, n.online ? 'rgba(0, 255, 168, 0.42)' : 'rgba(255, 92, 122, 0.38)');
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.fillStyle = halo;
      g.beginPath(); g.arc(np.x, np.y, r * 3.4, 0, Math.PI * 2); g.fill();

      // B2 底座：管理节点画大一点的外环，普通节点（B1）叠在它正上方
      if (isMgmt) {
        g.fillStyle = 'rgba(198, 243, 255, 0.16)';
        g.strokeStyle = MGMT_SHEATH;
        g.lineWidth = 1.4;
        g.beginPath(); g.arc(np.x, np.y, rBase, 0, Math.PI * 2); g.fill(); g.stroke();
      }

      if (isSel) {
        // 选中态：向外扩散的定位环
        var ring = (state.t * 0.9) % 1;
        g.strokeStyle = '#00E5FF';
        g.lineWidth = 1.2;
        g.globalAlpha = (1 - ring) * 0.8;
        g.beginPath(); g.arc(np.x, np.y, r + 4 + ring * 16, 0, Math.PI * 2); g.stroke();
        g.globalAlpha = a2;
      }

      if (n.enhanced) {
        // 增强模式：内侧蓝色细环
        g.strokeStyle = '#60A5FA';
        g.lineWidth = 1.2;
        g.setLineDash([2, 2]);
        g.beginPath(); g.arc(np.x, np.y, r + 2.6, 0, Math.PI * 2); g.stroke();
        g.setLineDash([]);
      }

      // 有同主机伙伴时，管理节点自己不再画圆点（伙伴的圆点就盖在底座正中）
      if (!isMgmt || !partner) {
        g.beginPath(); g.arc(np.x, np.y, r, 0, Math.PI * 2);
        if (n.online) { g.fillStyle = isSel ? '#00E5FF' : '#00FFA8'; g.fill(); }
        else { g.fillStyle = '#040B18'; g.fill(); g.strokeStyle = '#FF5C7A'; g.lineWidth = 1.5; g.stroke(); }
        if (n.self) { g.strokeStyle = '#E6F2FF'; g.lineWidth = 1.5; g.beginPath(); g.arc(np.x, np.y, r + 1.5, 0, Math.PI * 2); g.stroke(); }
      }

      // 标签：同主机合并成一个「B2 / B1」，普通伙伴只在选中 / 悬停时单独显示
      var label = null;
      if (isMgmt && partner) {
        label = dispName(n) + ' / ' + co.others.filter(function (k2) { return !!snMap[k2]; })
          .map(function (k2) { return dispName(nodeByKey[k2]); }).join(' / ');
      } else if (!co || isSel || isHover) {
        label = dispName(n);
      }
      if (label && (sn.named || isSel || isHover)) {
        g.font = '12px ' + font();
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillStyle = isSel || isHover ? '#E6F2FF' : '#9CC2EC';
        g.globalAlpha = a2 < 1 ? a2 : (isSel || isHover ? 1 : 0.9);
        var lx = np.x + (isMgmt && partner ? rBase : r) + 8;
        g.fillText(label, lx, np.y);
        if (L.sub || isSel || isHover) {
          g.fillStyle = '#6E97C4';
          g.fillText(n.ipv4, lx, np.y + 14);
        }
      }
      g.globalAlpha = 1;

      nodeR[n.key] = isMgmt && partner ? rBase : r;
      state.screenNodes.push({
        key: n.key, x: np.x, y: np.y,
        r: (isMgmt ? rBase : r) + 5,
        inner: isMgmt && partner ? 0 : r + 4       // 同心嵌套：内圈点普通节点，外环点管理节点
      });
    }

    // ---------- 到达涟漪 ----------
    for (var ri = ripples.length - 1; ri >= 0; ri--) {
      var rp = ripples[ri];
      var age = state.t - rp.t0;
      if (age > 0.9) { ripples.splice(ri, 1); continue; }
      var pn = snMap[rp.key];
      if (!pn) continue;
      g.strokeStyle = '#7CF5FF';
      g.lineWidth = 1;
      g.globalAlpha = (1 - age / 0.9) * 0.55;
      g.beginPath();
      g.arc(pn.x, pn.y, (nodeR[rp.key] || 6) + 3 + age * 14, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  /* ================================================================
   * 渲染循环
   * ================================================================ */

  var lastTs = 0;
  var lastHud = 0;

  function fmtCoord(v, pos, neg) {
    return Math.abs(v).toFixed(5) + '°' + (v >= 0 ? pos : neg);
  }

  function updateHud() {
    var el = document.getElementById('hud');
    if (!el) return;
    var p = screenToSphere(view.w / 2, view.h / 2);
    var ll = vecToLatLon(p);
    var zoom = Math.round(3.0 / state.dist * 100);
    setHTML(el,
      '<span>' + esc(T('hud.center')) + ' ' + fmtCoord(ll.lat, 'N', 'S') + ' ' + fmtCoord(ll.lon, 'E', 'W') + '</span>' +
      '<span>' + esc(T('hud.zoom')) + ' ' + zoom + '%</span>' +
      '<span>' + esc(T('hud.nodes')) + ' ' + statNodes().length + '</span>');
  }

  function frame(ts) {
    var dt = Math.min(0.05, (ts - lastTs) / 1000 || 0);
    lastTs = ts;
    state.t += dt;
    state.dt = dt;

    if (!state.dragging) {
      if (state.autoRotate) state.rotY += dt * 0.06;
      state.rotX += state.velX * dt;
      state.rotY += state.velY * dt;
      state.velX *= 0.92;
      state.velY *= 0.92;
    }
    state.rotX = Math.max(-1.45, Math.min(1.45, state.rotX));

    camera.position.set(0, 0, state.dist * R);
    camera.lookAt(0, 0, 0);
    globeGroup.rotation.set(state.rotX, state.rotY, 0, 'XYZ');

    renderer.render(scene, camera);
    drawOverlay();
    if (state.view === 'globe') drawBeatStrip();

    if (ts - lastHud > 200) { lastHud = ts; updateHud(); }

    requestAnimationFrame(frame);
  }

  /* ================================================================
   * 地球交互
   * ================================================================ */

  var pointers = {};

  function bindGlobeEvents() {
    var el = overlayCanvas;

    el.addEventListener('pointerdown', function (ev) {
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      state.dragging = true;
      state.moved = 0;
      state.lastX = ev.clientX;
      state.lastY = ev.clientY;
      state.velX = 0; state.velY = 0;
      el.classList.add('dragging');
      try { el.setPointerCapture(ev.pointerId); } catch (e) {}
    });

    el.addEventListener('pointermove', function (ev) {
      var rect = el.getBoundingClientRect();
      var mx = ev.clientX - rect.left, my = ev.clientY - rect.top;

      if (state.dragging) {
        // 双指捏合缩放
        if (pointers[ev.pointerId]) {
          var prev = pointers[ev.pointerId];
          var ids = Object.keys(pointers);
          if (ids.length >= 2) {
            var other = pointers[ids[0] === String(ev.pointerId) ? ids[1] : ids[0]];
            var d0 = Math.sqrt((prev.x - other.x) * (prev.x - other.x) + (prev.y - other.y) * (prev.y - other.y));
            var d1 = Math.sqrt((ev.clientX - other.x) * (ev.clientX - other.x) + (ev.clientY - other.y) * (ev.clientY - other.y));
            if (d0 > 10 && d1 > 10) {
              state.dist = Math.max(1.1, Math.min(4.2, state.dist * (d0 / d1)));
            }
            prev.x = ev.clientX; prev.y = ev.clientY;
            state.moved += 99;
            return;
          }
          prev.x = ev.clientX; prev.y = ev.clientY;
        }
        var dx = ev.clientX - state.lastX;
        var dy = ev.clientY - state.lastY;
        state.lastX = ev.clientX;
        state.lastY = ev.clientY;
        state.moved += Math.abs(dx) + Math.abs(dy);
        var k = 0.0055 * (state.dist / 3.0);
        // 抓取语义：表面跟随鼠标移动（向右拖 → 正面点右移；向下拖 → 正面点下移）
        state.rotY += dx * k;
        state.rotX += dy * k;
        state.velY = dx * k * 30;
        state.velX = dy * k * 30;
        hideTooltip();
        return;
      }

      var hit = hitNode(mx, my);
      state.hover = hit ? hit.key : null;
      el.style.cursor = hit ? 'pointer' : 'grab';
      if (hit) showTooltip(hit, mx, my); else hideTooltip();
    });

    function endDrag(ev) {
      delete pointers[ev.pointerId];
      if (!state.dragging) return;
      state.dragging = false;
      el.classList.remove('dragging');
      try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
      if (state.moved < 5) {
        var rect = el.getBoundingClientRect();
        var hit = hitNode(ev.clientX - rect.left, ev.clientY - rect.top);
        selectNode(hit ? hit.key : null);
      }
    }
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('pointerleave', function () { state.hover = null; hideTooltip(); });

    el.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var factor = Math.exp(ev.deltaY * 0.0011);
      state.dist = Math.max(1.1, Math.min(4.2, state.dist * factor));
    }, { passive: false });

    el.addEventListener('dblclick', function (ev) {
      var rect = el.getBoundingClientRect();
      var p = screenToSphere(ev.clientX - rect.left, ev.clientY - rect.top);
      var ll = vecToLatLon(p);
      var ang = focusAngles(ll.lat, ll.lon);
      animateTo(ang.a, ang.b);
    });
  }

  function animateTo(a, b) {
    var a0 = state.rotX, b0 = state.rotY;
    var db = b - b0;
    while (db > Math.PI) db -= 2 * Math.PI;
    while (db < -Math.PI) db += 2 * Math.PI;
    var t0 = performance.now(), dur = 600;
    function step(now) {
      var k = Math.min(1, (now - t0) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      state.rotX = a0 + (a - a0) * e;
      state.rotY = b0 + db * e;
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function hitNode(x, y) {
    var best = null, bestScore = 1e9;
    state.screenNodes.forEach(function (n) {
      var d = Math.sqrt((n.x - x) * (n.x - x) + (n.y - y) * (n.y - y));
      if (d > n.r) return;
      // 同心嵌套：点在哪个圈里就选哪个（内圈普通节点优先于外环管理节点）
      var score = (n.inner > 0 && d < n.inner) ? n.inner : n.r + 1000;
      if (score < bestScore) { best = n; bestScore = score; }
    });
    return best;
  }

  function showTooltip(n, x, y) {
    var node = nodeByKey[n.key];
    var tip = document.getElementById('tooltip');
    var peers = edgesOf(node.key);
    var lat = peers.length ? (peers.reduce(function (s, e) { return s + e.latency; }, 0) / peers.length) : null;
    tip.innerHTML =
      '<div class="tooltip-title">' + esc(dispName(node)) + '</div>' +
      '<div class="tooltip-sub">' + esc(node.ipv4) + (lat !== null ? ' · ' + esc(T('tip.avgdelay')) + ' ' + lat.toFixed(1) + ' ms' : '') + '</div>' +
      '<div class="tooltip-sub">' + (node.geo.city ? esc(cityName(node.geo.city)) : esc(T('tip.unlocated'))) +
      ' · ' + esc(node.online ? T('tip.online') : T('tip.offline')) + '</div>';
    tip.classList.add('show');
    tip.style.left = Math.min(view.w - 220, x + 14) + 'px';
    tip.style.top = Math.max(8, y - 16) + 'px';
  }

  function hideTooltip() {
    document.getElementById('tooltip').classList.remove('show');
  }

  /* ================================================================
   * 数据辅助
   * ================================================================ */

  function edgesOf(key) {
    return statEdges().filter(function (e) { return e.a === key || e.b === key; });
  }

  function totalRate() {
    var s = 0;
    statEdges().forEach(function (e) {
      if (e.rateAB) s += e.rateAB;
      if (e.rateBA) s += e.rateBA;
    });
    return s;
  }

  function fmtRate(bps) {
    if (bps === null || bps === undefined) return '—';
    if (bps >= 1e9) return (bps / 1e9).toFixed(2) + ' Gbps';
    if (bps >= 1e6) return (bps / 1e6).toFixed(1) + ' Mbps';
    if (bps >= 1e3) return (bps / 1e3).toFixed(1) + ' kbps';
    return bps.toFixed(0) + ' bps';
  }

  function fmtBytes(b) {
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
    return b + ' B';
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function nodeMatchesFilter(n) {
    if (state.filter === 'online' && !n.online) return false;
    if (state.filter === 'offline' && n.online) return false;
    if (state.filter === 'relay' && !edgesOf(n.key).some(function (e) { return e.type === 'relay'; })) return false;
    if (state.filter === 'unlocated' && n.geo.source !== 'unknown') return false;
    if (state.filter === 'enhanced' && !n.enhanced) return false;
    if (state.search) {
      var q = state.search.toLowerCase();
      var hay = [n.hostname, n.ipv4, n.geo.city || '', cityName(n.geo.city)].join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }

  /* ================================================================
   * UI 渲染
   * ================================================================ */

  /* 实时帧每 ≤400ms 就重绘一次面板，而重绘是整块 innerHTML 重建：
   * 正在输入的 input 会被连根换掉 → 焦点、光标位置、输入法组合全丢；
   * 正在被选中的文字同样会被换掉 → 选不中、复制不了。
   * 所以：① 内容没变就根本不碰 DOM；② 有输入焦点 / 选区 / 正在拖选时先记账，
   * 等这些状态结束后再补一次重绘。 */
  function isEditing(box) {
    var ae = document.activeElement;
    if (!ae || !box || !box.contains(ae)) return false;
    var tag = ae.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable === true;
  }

  /* 选区是否落在这个容器里（读选区本身不破坏选区） */
  function selectionInside(box) {
    if (!box || !window.getSelection) return false;
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    for (var i = 0; i < sel.rangeCount; i++) {
      var r = sel.getRangeAt(i);
      var ca = r.commonAncestorContainer;
      if (ca && box.contains(ca)) return true;
    }
    return false;
  }

  /* 鼠标左键按下 ~ 抬起之间算「正在拖选」，这期间一律不重绘 */
  var selecting = false;
  var selectingAt = 0;
  var pendingBoxes = [];   // 被守卫住、等待补绘的容器
  var pendingTexts = [];   // 被守卫住、等待补写的文本节点
  var htmlBoxes = [];      // 用 setHTML 写过、缓存了上次 HTML 的容器

  function userHolding(box) {
    return selecting || isEditing(box) || selectionInside(box);
  }

  function track(list, el) {
    if (list.indexOf(el) < 0) list.push(el);
  }
  function untrack(list, el) {
    var i = list.indexOf(el);
    if (i >= 0) list.splice(i, 1);
  }

  /* 内容没变就完全不碰 DOM —— 选区、hover、滚动位置、展开状态都不会被冲掉 */
  function setHTML(box, html) {
    if (!box) return false;
    track(htmlBoxes, box);
    if (box.__html === html) return false;
    if (userHolding(box)) {
      box.__pendHtml = html;
      track(pendingBoxes, box);
      return false;
    }
    box.__html = html;
    box.__pendHtml = null;
    untrack(pendingBoxes, box);
    box.innerHTML = html;
    return true;
  }

  function setText(el, s) {
    if (!el) return false;
    s = s === null || s === undefined ? '' : String(s);
    if (el.textContent === s) return false;      // 相同就不写：读 textContent 不会破坏选区
    if (userHolding(el)) {
      el.__pendText = s;
      track(pendingTexts, el);
      return false;
    }
    el.__pendText = null;
    untrack(pendingTexts, el);
    el.textContent = s;
    return true;
  }

  /* 语言切换 / 网络切换会改子节点文本，缓存必须作废，否则会「内容变了却不重绘」 */
  function invalidateHtml() {
    htmlBoxes.forEach(function (b) { b.__html = null; });
  }

  /* 非输入类焦点（按钮 / 行）：重绘后把焦点接回去，键盘操作不至于被打断 */
  function focusPath(el) {
    if (el.id) return '#' + el.id;
    var parts = [];
    var cur = el;
    while (cur && cur.parentNode && parts.length < 6) {
      var sibs = cur.parentNode.children;
      var idx = Array.prototype.indexOf.call(sibs, cur);
      parts.unshift(cur.tagName.toLowerCase() + ':nth-child(' + (idx + 1) + ')');
      cur = cur.parentNode;
    }
    return parts.join('>');
  }

  function renderGuarded(box, fn) {
    if (!box) { fn(); return; }
    if (userHolding(box)) {
      box.__pending = fn;
      track(pendingBoxes, box);
      return;
    }
    box.__pending = null;
    untrack(pendingBoxes, box);
    var top = box.scrollTop;
    var ae = document.activeElement;
    var keep = ae && box.contains(ae) ? focusPath(ae) : null;
    fn();
    box.scrollTop = top;   // 重建后别把滚动位置跳回顶部
    if (keep) {
      var again = null;
      try { again = box.querySelector(keep); } catch (e) { again = null; }
      if (again && again !== document.activeElement && again.focus) {
        try { again.focus({ preventScroll: true }); } catch (e2) { again.focus(); }
      }
    }
  }

  /* 拖选 / 选中 / 输入状态结束后，把欠着的重绘补上。
   * 优先补「整段渲染函数」而不是裸 HTML —— 渲染函数里的事件绑定才不会丢。 */
  function flushPending() {
    if (selecting && Date.now() - selectingAt > 2500) selecting = false;  // 兜底：鼠标在窗口外松开
    var i, box, el;
    if (pendingBoxes.length) {
      var boxes = pendingBoxes.slice();
      for (i = 0; i < boxes.length; i++) {
        box = boxes[i];
        if (userHolding(box)) continue;
        var f = box.__pending;
        if (f) {
          renderGuarded(box, f);
        } else if (box.__pendHtml !== null && box.__pendHtml !== undefined) {
          setHTML(box, box.__pendHtml);
        } else {
          untrack(pendingBoxes, box);
        }
      }
    }
    if (pendingTexts.length) {
      var texts = pendingTexts.slice();
      for (i = 0; i < texts.length; i++) {
        el = texts[i];
        if (userHolding(el)) continue;
        setText(el, el.__pendText);
      }
    }
  }

  function bindSelectionGuard() {
    document.addEventListener('mousedown', function (e) {
      if (e.button === 0) { selecting = true; selectingAt = Date.now(); }
    }, true);
    var up = function () { selecting = false; selectingAt = 0; setTimeout(flushPending, 0); };
    document.addEventListener('mouseup', up, true);
    window.addEventListener('blur', up);
    document.addEventListener('selectionchange', function () { setTimeout(flushPending, 0); });
    document.addEventListener('focusout', function () { setTimeout(flushPending, 0); }, true);
    document.addEventListener('keyup', function () { setTimeout(flushPending, 0); }, true);
    setInterval(flushPending, 800);   // 兜底：任何漏掉的事件都能把欠账补上
  }

  function renderMetrics() {
    renderGuarded(document.getElementById('metrics'), renderMetricsNow);
  }

  function renderMetricsNow() {
    var ns = statNodes(), es = statEdges();
    var total = ns.length;
    var online = ns.filter(function (n) { return n.online; }).length;
    var direct = es.filter(function (e) { return e.type === 'direct'; }).length;
    var relay = es.filter(function (e) { return e.type === 'relay'; }).length;
    var lat = es.reduce(function (s, e) { return s + e.latency; }, 0) / Math.max(1, es.length);
    var alerts = ns.filter(function (n) { return !n.online; }).length +
      es.filter(function (e) { return e.loss > 1 || e.latency > 200; }).length;

    var rateTxt = fmtRate(totalRate()).split(' ');
    var items = [
      { id: 'all', label: T('m.total'), value: total, unit: T('unit.node'), sub: T('m.sub.route'), tone: 'cyan' },
      { id: 'online', label: T('m.online'), value: online, unit: T('unit.node'), dot: 'ok', tone: 'green',
        sub: T('m.sub.onlinerate', { p: Math.round(online / Math.max(1, total) * 100) }) },
      { id: 'direct', label: T('m.direct'), value: direct, unit: T('unit.edge'), sub: T('m.sub.p2p'), tone: 'blue' },
      { id: 'relay', label: T('m.relay'), value: relay, unit: T('unit.edge'), dot: relay ? 'warn' : null, tone: 'amber',
        sub: T('m.sub.relay') },
      { id: 'rate', label: T('m.rate'), value: rateTxt[0], unit: rateTxt[1], sub: T('m.sub.flow'), tone: 'cyan' },
      { id: 'latency', label: T('m.latency'), value: lat.toFixed(1), unit: 'ms', sub: T('m.sub.latavg'), tone: 'blue' },
      { id: 'alert', label: T('m.alert'), value: alerts, unit: T('unit.item'), dot: alerts ? 'err' : null, tone: alerts ? 'red' : 'green',
        sub: alerts ? T('m.sub.need') : T('m.sub.ok') }
    ];

    var box = document.getElementById('metrics');
    if (!setHTML(box, items.map(function (it) {
      return '<button class="metric tone-' + it.tone + '" data-metric="' + it.id + '">' +
        '<span class="metric-label">' + (it.dot ? '<span class="dot ' + it.dot + '"></span>' : '') + esc(it.label) + '</span>' +
        '<span class="metric-value">' + esc(it.value) + (it.unit ? '<span class="metric-unit">' + esc(it.unit) + '</span>' : '') + '</span>' +
        '<span class="metric-sub">' + esc(it.sub) + '</span>' +
        '</button>';
    }).join(''))) return;

    box.querySelectorAll('.metric').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-metric');
        if (id === 'online' || id === 'relay' || id === 'all') {
          state.filter = id === 'all' ? 'all' : id;
          renderFilters(); renderNodeList();
        }
      });
    });
  }

  function renderFilters() {
    renderGuarded(document.getElementById('filters'), renderFiltersNow);
  }

  function renderFiltersNow() {
    var defs = [
      { id: 'all', name: T('f.all') },
      { id: 'online', name: T('f.online') },
      { id: 'offline', name: T('f.offline') },
      { id: 'relay', name: T('f.relay') },
      { id: 'unlocated', name: T('f.unlocated') },
      { id: 'enhanced', name: T('f.enhanced') }
    ];
    var box = document.getElementById('filters');
    if (!setHTML(box, defs.map(function (d) {
      return '<button class="chip' + (state.filter === d.id ? ' active' : '') + '" data-filter="' + d.id + '">' + esc(d.name) + '</button>';
    }).join(''))) return;
    box.querySelectorAll('.chip').forEach(function (b) {
      b.addEventListener('click', function () {
        state.filter = b.getAttribute('data-filter');
        renderFilters(); renderNodeList();
      });
    });
  }

  function renderNodeList() {
    renderGuarded(document.getElementById('nodeList'), renderNodeListNow);
  }

  function renderNodeListNow() {
    var box = document.getElementById('nodeList');
    var list = state.nodes.filter(function (n) { return isShown(n) && nodeMatchesFilter(n); });
    var gone = state.nodes.filter(function (n) { return !isShown(n); });

    var html = '';
    if (!list.length) html += '<div class="empty">' + esc(T('list.empty')) + '</div>';
    html += list.map(function (n) {
      var peers = edgesOf(n.key);
      var relay = peers.some(function (e) { return e.type === 'relay'; });
      var tags = '';
      if (relay) tags += '<span class="tag warn">' + esc(T('tag.relay')) + '</span>';
      if (n.enhanced) tags += '<span class="tag info">' + esc(T('tag.enhanced')) + '</span>';
      if (n.geo.source === 'unknown') tags += '<span class="tag">' + esc(T('tag.unlocated')) + '</span>';
      if (n.role === 'mgmt') tags += '<span class="tag ok">' + esc(T('tag.mgmt')) + '</span>';
      if (n.host) tags += '<span class="tag">' + esc(T('tag.coloc')) + '</span>';

      var meta = n.geo.city ? esc(cityName(n.geo.city)) : '—';
      var nameLine = n.alias ? n.alias : (n.hostname + '（' + n.ipv4 + '）');
      var subLine = n.alias ? n.ipv4 : '';
      return '<div class="node-row' + (state.selected === n.key ? ' selected' : '') + '" data-key="' + n.key + '">' +
        '<span class="dot ' + (n.online ? 'ok' : '') + '"></span>' +
        '<span class="node-main"><div class="node-name">' + esc(nameLine) + '</div>' +
        (subLine ? '<div class="node-ip">' + esc(subLine) + '</div>' : '') + '</span>' +
        '<span class="node-meta"><div>' + meta + '</div><div class="node-flags">' + tags + '</div></span>' +
        '<span class="row-act" data-hide="' + n.key + '" title="' + esc(T('btn.hide')) + '">' + esc(T('btn.hide')) + '</span>' +
        '</div>';
    }).join('');

    if (gone.length) {
      html += '<div class="list-sep">' + esc(T('list.gone', { n: gone.length })) + '</div>';
      html += gone.map(function (n) {
        return '<div class="node-row gone">' +
          '<span class="dot ' + (n.online ? 'ok' : '') + '"></span>' +
          '<span class="node-main"><div class="node-name">' + esc(dispName(n)) + '</div>' +
          '<div class="node-ip">' + esc(n.excluded ? T('tag.excluded') : T('tag.hidden')) + ' · ' + esc(n.ipv4) + '</div></span>' +
          '<span class="node-meta"><span class="row-act" data-restore="' + n.key + '">' + esc(T('btn.restore')) + '</span></span>' +
          '</div>';
      }).join('');
    }

    if (!setHTML(box, html)) return;

    box.querySelectorAll('.node-row[data-key]').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        if (ev.target && ev.target.getAttribute && ev.target.getAttribute('data-hide')) return;
        var key = b.getAttribute('data-key');
        selectNode(state.selected === key ? null : key);
      });
    });
    box.querySelectorAll('[data-hide]').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var n = nodeByKey[b.getAttribute('data-hide')];
        if (!n) return;
        n.hidden = true;
        if (state.selected === n.key) state.selected = null;
        buildArcs(); renderAll();
      });
    });
    box.querySelectorAll('[data-restore]').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var n = nodeByKey[b.getAttribute('data-restore')];
        if (!n) return;
        n.hidden = false; n.excluded = false;
        computeImportance();
        buildArcs(); renderAll();
      });
    });
  }

  /* 图例线型：颜色 = 协议族，虚实 = 可靠性 */
  function legendLineSvg(t) {
    var dash = t.dash ? ' stroke-dasharray="' + t.dash.join(' ') + '"' : '';
    return '<svg class="legend-svg" width="34" height="12" viewBox="0 0 34 12">' +
      '<line x1="1" y1="6" x2="33" y2="6" stroke="' + t.color + '" stroke-width="2"' + dash +
      (t.dash && t.dash[0] <= 2 ? ' stroke-linecap="round"' : '') + '/></svg>';
  }

  /* 地球下方的连线范围开关：只看管理节点 / 只看普通节点 / 全部 */
  function renderScopeBar() {
    var box = document.getElementById('scopeBar');
    if (!box) return;
    var c = scopeCounts();
    var items = [
      { id: 'mgmt', label: T('scope.mgmt'), n: c.mgmt },
      { id: 'normal', label: T('scope.normal'), n: c.normal },
      { id: 'both', label: T('scope.both'), n: c.all }
    ];
    if (!setHTML(box, '<span class="scope-label">' + esc(T('scope.label')) + '</span>' +
      items.map(function (it) {
        return '<button class="scope-btn' + (state.scope === it.id ? ' active' : '') + '" data-scope="' + it.id + '">' +
          esc(it.label) + '<span class="scope-n">' + it.n + '</span></button>';
      }).join('') +
      '<span class="scope-hint">' + esc(T('scope.hint')) + '</span>')) return;
    box.querySelectorAll('[data-scope]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.scope = b.getAttribute('data-scope');
        buildArcs();
        renderScopeBar();
      });
    });
  }

  function legendMgmtSvg() {
    return '<svg class="legend-svg" width="34" height="12" viewBox="0 0 34 12">' +
      '<line x1="2" y1="6" x2="32" y2="6" stroke="' + MGMT_SHEATH + '" stroke-width="7.5" stroke-opacity="0.34" stroke-linecap="round"/>' +
      '<line x1="2" y1="6" x2="32" y2="6" stroke="#2DD4BF" stroke-width="2"/></svg>';
  }

  function legendTideSvg() {
    return '<svg class="legend-svg" width="34" height="14" viewBox="0 0 34 14">' +
      '<circle cx="17" cy="7" r="2.2" fill="#00FFA8"/>' +
      '<circle cx="17" cy="7" r="5" fill="none" stroke="#00FFA8" stroke-opacity="0.7" stroke-width="1"/>' +
      '<circle cx="17" cy="7" r="6.6" fill="none" stroke="#00FFA8" stroke-opacity="0.3" stroke-width="1"/></svg>';
  }

  function renderLegend() {
    renderGuarded(document.getElementById('legend'), renderLegendNow);
  }

  function renderLegendNow() {
    var box = document.getElementById('legend');
    var links = LINK_TYPES.map(function (t) {
      return '<button class="legend-item' + (state.hiddenTypes[t.id] ? ' off' : '') + '" data-type="' + t.id + '">' +
        legendLineSvg(t) + esc(linkName(t.id)) + '</button>';
    }).join('');
    var mgmtItem = '<span class="legend-item">' + legendMgmtSvg() + esc(T('link.mgmt')) + '</span>';

    var pm = state.particleMode;
    var diff = pm === 'solid-diff' || pm === 'ring-diff';
    var hollow = pm === 'ring-same' || pm === 'ring-diff';
    var cAB = diff ? DIR_COLORS.AB : '#9CC2EC';
    var cBA = diff ? DIR_COLORS.BA : '#9CC2EC';
    var rxDot = hollow
      ? '<span class="legend-dot hollow" style="border-color:' + cBA + '"></span>'
      : '<span class="legend-dot" style="background:' + cBA + '"></span>';

    if (!setHTML(box,
      '<div class="legend-row">' +
      '<div class="legend-scroll">' +
      '<span class="legend-label">' + esc(T('legend.links')) + '</span>' + links +
      '</div>' +
      '<span class="legend-toggle"><label class="legend-item"><input type="checkbox" id="lgSplit"> ' +
      esc(T('legend.split')) + '</label>' +
      '<button class="legend-item" id="lgFold">' + esc(T(state.legendFold ? 'legend.expand' : 'legend.fold')) + '</button></span>' +
      '</div>' +
      (state.legendFold ? '' :
      '<div class="legend-row"><div class="legend-scroll">' +
      '<span class="legend-label">' + esc(T('legend.flow')) + '</span>' +
      '<span class="legend-item legend-note">' + esc(T('rhythm.' + state.rhythm)) + '</span>' +
      '<span class="legend-item"><span class="legend-dot" style="background:' + cAB + '"></span>' + esc(T('legend.tx')) + '</span>' +
      '<span class="legend-item">' + rxDot + esc(T('legend.rx')) + '</span>' +
      '<span class="legend-sep"></span>' +
      '<span class="legend-label">' + esc(T('legend.nodes')) + '</span>' +
      '<span class="legend-item"><span class="legend-node" style="background:#00FFA8;border-color:#00FFA8"></span>' + esc(T('tip.online')) + '</span>' +
      '<span class="legend-item"><span class="legend-node" style="background:transparent;border-color:#FF5C7A"></span>' + esc(T('tip.offline')) + '</span>' +
      '<span class="legend-item">' + legendTideSvg() + esc(T('legend.tide')) + '</span>' +
      '<span class="legend-sep"></span>' + mgmtItem +
      '<span class="legend-sep"></span>' +
      '<span class="legend-label" title="' + esc(T('legend.detail.title')) + '">' + esc(T('legend.detail')) + '</span>' +
      '<span class="legend-item legend-note" title="' + esc(T('legend.detail.title')) + '">' +
      esc(T('legend.detail.note')) + '</span>' +
      '</div></div>'))) {
      var sp0 = document.getElementById('lgSplit');
      if (sp0) sp0.checked = state.split;
      return;
    }

    box.querySelectorAll('[data-type]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-type');
        state.hiddenTypes[id] = !state.hiddenTypes[id];
        renderLegend();
      });
    });
    var fold = document.getElementById('lgFold');
    if (fold) {
      fold.addEventListener('click', function () {
        state.legendFold = !state.legendFold;
        renderLegend();
      });
    }
    var sp = document.getElementById('lgSplit');
    sp.checked = state.split;
    sp.addEventListener('change', function () {
      state.split = sp.checked;
      document.getElementById('setSplit').checked = state.split;
      buildArcs();
    });
  }

  function renderTray() {
    renderGuarded(document.getElementById('tray'), renderTrayNow);
  }

  function renderTrayNow() {
    var un = state.nodes.filter(function (n) { return isShown(n) && n.geo.source === 'unknown'; });
    var tray = document.getElementById('tray');
    if (!un.length) { tray.hidden = true; return; }
    tray.hidden = false;
    var box = document.getElementById('trayItems');
    if (!setHTML(box, un.map(function (n) {
      return '<button class="tray-item" data-key="' + n.key + '">' + esc(n.hostname) + '</button>';
    }).join(''))) return;
    box.querySelectorAll('.tray-item').forEach(function (b) {
      b.addEventListener('click', function () { openLocationModal(b.getAttribute('data-key')); });
    });
  }

  function renderDetail() {
    renderGuarded(document.getElementById('detail'), renderDetailNow);
  }

  function renderDetailNow() {
    var box = document.getElementById('detail');
    var title = document.getElementById('detailTitle');

    if (!state.selected) {
      setText(title, T('detail.overview'));
      var alerts = [];
      statNodes().forEach(function (n) {
        if (!n.online) alerts.push({ dot: 'err', text: T('alert.offline', { h: n.hostname }) });
      });
      statEdges().forEach(function (e) {
        if (e.loss > 1) alerts.push({ dot: 'warn', text: T('alert.loss', { a: nodeByKey[e.a].hostname, b: nodeByKey[e.b].hostname, v: e.loss }) });
        if (e.latency > 200) alerts.push({ dot: 'warn', text: T('alert.latency', { a: nodeByKey[e.a].hostname, b: nodeByKey[e.b].hostname, v: e.latency }) });
      });

      var enhanced = statNodes().filter(function (n) { return n.enhanced; }).length;
      setHTML(box,
        '<div class="detail-section">' +
        '<div class="section-title">' + esc(T('sec.source')) + '</div>' +
        '<dl class="kv">' +
        '<dt>' + esc(T('kv.topo')) + '</dt><dd>' + esc(liveMode && state.liveSource
          ? (state.liveSource.topology || T('kv.topo.full')) : T('kv.topo.full')) + '</dd>' +
        '<dt>' + esc(T('kv.enhanced')) + '</dt><dd>' + enhanced + ' / ' + statNodes().length + '</dd>' +
        '<dt>' + esc(T('kv.flowcover')) + '</dt><dd>' + statEdges().filter(function (e) { return e.rateAB !== null; }).length + ' / ' + statEdges().length + '</dd>' +
        '<dt>' + esc(T('kv.dedup')) + '</dt><dd>' + esc(liveMode
          ? T('kv.dedup.live', { a: rawReportCount(), b: statEdges().length })
          : T('kv.dedup.val', { a: curNet().rawCount, b: curNet().edges.length })) + '</dd>' +
        '</dl></div>' +
        '<div class="detail-section"><div class="section-title">' + esc(T('sec.alerts')) + '</div>' +
        (alerts.length ? alerts.map(function (a) {
          return '<div class="alert-row"><span class="dot ' + a.dot + '"></span><span>' + esc(a.text) + '</span></div>';
        }).join('') : '<div class="empty" style="padding:12px 0">' + esc(T('empty.noalerts')) + '</div>') +
        '</div>' +
        '<div class="detail-section"><div class="section-title">' + esc(T('sec.events')) + '</div>' +
        state.events.slice(0, 4).map(function (ev) {
          var txt = ev.raw !== undefined ? (ev.type + ' · ' + ev.raw)
            : (T(ev.typeKey) + ' · ' + ev.target);
          return '<div class="event-row"><span class="event-time">' + ev.ts + '</span><span>' +
            esc(txt) + '</span></div>';
        }).join('') +
        '</div>');
      return;
    }

    var n = nodeByKey[state.selected];
    if (!n) { state.selected = null; renderDetail(); return; }   // 节点已从快照消失
    setText(title, T('detail.node'));
    var peers = edgesOf(n.key);

    var geoSrc = { ip: T('geo.ip'), custom: T('geo.custom'), unknown: T('geo.unknown') }[n.geo.source];
    var peerHtml = peers.map(function (e) {
      var other = nodeByKey[e.a === n.key ? e.b : e.a];
      var st = linkStyle(e);
      var flow = e.rateAB === null ? T('peer.noflow') :
        (T('peer.tx') + ' ' + fmtRate(e.a === n.key ? e.rateAB : e.rateBA) + ' · ' +
          T('peer.rx') + ' ' + fmtRate(e.a === n.key ? e.rateBA : e.rateAB));
      var srcTxt = (e.srcs || []).map(function (k) { return k === 'self' ? 'B2' : (nodeByKey[k] ? nodeByKey[k].hostname : k); }).join(' / ');
      return '<div class="peer-row">' +
        '<span class="peer-name">' + esc(other.hostname) + '</span>' +
        '<span><span class="tag" style="border-color:' + st.color + ';color:' + st.color + '">' + esc(linkName(st.id)) + '</span></span>' +
        '<span class="peer-metrics"><span>' + esc(T('peer.latency')) + ' ' + e.latency.toFixed(1) + ' ms</span>' +
        '<span>' + esc(T('peer.loss')) + ' ' + e.loss + '%</span><span>' + esc(flow) + '</span>' +
        '<span>' + esc(T('peer.src')) + ' ' + esc(srcTxt) + '</span></span>' +
        '</div>';
    }).join('');

    if (!setHTML(box,
      '<div class="detail-head">' +
      '<h3 class="detail-name">' + esc(dispName(n)) + '</h3>' +
      '<div class="detail-sub">' + esc(n.ipv4) + ' · ' + esc(n.online ? T('tip.online') : T('tip.offline')) +
      (n.self ? ' · ' + esc(T('tag.self')) : '') + '</div>' +
      '</div>' +
      '<div class="detail-section"><div class="section-title">' + esc(T('sec.identity')) + '</div>' +
      '<div class="alias-row"><label for="aliasInput">' + esc(T('kv.alias')) + '</label>' +
      '<input class="input" id="aliasInput" maxlength="32" data-i18n-ph="alias.ph" placeholder="' + esc(T('alias.ph')) + '" value="' + esc(n.alias || '') + '"></div>' +
      '<div class="detail-actions">' +
      '<button class="btn" id="btnHide">' + esc(T('btn.hide')) + '</button>' +
      '<button class="btn text" id="btnExclude">' + esc(T('btn.exclude')) + '</button>' +
      '</div></div>' +
      '<div class="detail-section"><div class="section-title">' + esc(T('sec.location')) + '</div><dl class="kv">' +
      '<dt>' + esc(T('kv.city')) + '</dt><dd>' + esc(n.geo.city ? cityName(n.geo.city) : '—') + '</dd>' +
      '<dt>' + esc(T('kv.coord')) + '</dt><dd>' + (n.geo.lat === null ? '—' : n.geo.lat.toFixed(5) + ', ' + n.geo.lon.toFixed(5)) + '</dd>' +
      '<dt>' + esc(T('kv.source')) + '</dt><dd>' + esc(geoSrc) + '</dd>' +
      '</dl>' +
      '<div style="margin-top:12px;display:flex;gap:8px">' +
      '<button class="btn" id="btnLoc">' + esc(T('btn.customloc')) + '</button>' +
      (n.geo.source === 'custom' ? '<button class="btn text" id="btnLocClear">' + esc(T('btn.clearcustom')) + '</button>' : '') +
      '</div></div>' +
      '<div class="detail-section"><div class="section-title">' + esc(T('sec.network')) + '</div><dl class="kv">' +
      '<dt>' + esc(T('kv.role')) + '</dt><dd>' + esc(n.role === 'mgmt' ? T('val.role.mgmt') : T('val.role.normal')) +
      (n.host ? ' · ' + esc(T('tag.coloc')) + ' ' + esc(nodeByKey[n.host].hostname) : '') + '</dd>' +
      '<dt>' + esc(T('kv.version')) + '</dt><dd>' + esc(n.version) + '</dd>' +
      '<dt>' + esc(T('kv.nat')) + '</dt><dd>' + esc(n.nat) + '</dd>' +
      '<dt>' + esc(T('kv.publicip')) + '</dt><dd>' + (n.publicIps.length ? esc(n.publicIps.join(', ')) : esc(T('val.notobtained'))) + '</dd>' +
      '<dt>' + esc(T('kv.ports')) + '</dt><dd>' + (n.ports.length ? n.ports[0] + ' – ' + n.ports[1] : '—') + '</dd>' +
      '<dt>' + esc(T('kv.listeners')) + '</dt><dd>' + (n.listeners.length ? esc(n.listeners.join('<br>')) : '—') + '</dd>' +
      '<dt>' + esc(T('kv.enhancedmode')) + '</dt><dd>' + esc(n.enhanced ? T('val.on') : T('val.off')) + '</dd>' +
      '<dt>' + esc(T('kv.importance')) + '</dt><dd>' + Math.round((n.imp || 0) * 100) + '% · ' +
      esc(T('kv.importance.sub', { d: n._deg || 0, r: fmtRate(n._rate || 0), l: (n._lat || 0).toFixed(1) })) + '</dd>' +
      '</dl></div>' +
      '<div class="detail-section"><div class="section-title">' + esc(T('sec.peers', { n: peers.length })) + '</div>' +
      (peerHtml || '<div class="empty" style="padding:12px 0">' + esc(T('empty.nopeers')) + '</div>') +
      '</div>')) return;

    document.getElementById('btnLoc').addEventListener('click', function () { openLocationModal(n.key); });
    var aliasInput = document.getElementById('aliasInput');
    if (aliasInput) {
      aliasInput.addEventListener('change', function () {
        n.alias = aliasInput.value.trim();
        if (liveMode && window.__shadowLiveSetFlags) {
          window.__shadowLiveSetFlags(n.key, n.alias, n.hidden, n.excluded);
        }
        renderNodeList();
        renderDetail();
      });
    }
    var bh = document.getElementById('btnHide');
    if (bh) bh.addEventListener('click', function () {
      n.hidden = true;
      if (liveMode && window.__shadowLiveSetFlags) {
        window.__shadowLiveSetFlags(n.key, n.alias, n.hidden, n.excluded);
      }
      state.selected = null;
      buildArcs(); renderAll();
    });
    var be = document.getElementById('btnExclude');
    if (be) be.addEventListener('click', function () {
      n.excluded = true;
      if (liveMode && window.__shadowLiveSetFlags) {
        window.__shadowLiveSetFlags(n.key, n.alias, n.hidden, n.excluded);
      }
      state.selected = null;
      computeImportance();
      buildArcs(); renderAll();
    });
    var clr = document.getElementById('btnLocClear');
    if (clr) clr.addEventListener('click', function () {
      if (liveMode && window.__shadowLiveClearLocation) window.__shadowLiveClearLocation(n.key);
      if (n.publicIps.length) {
        n.geo = { source: 'ip', lat: n.geo.lat, lon: n.geo.lon, city: n.geo.city };
      } else {
        n.geo = { source: 'unknown', lat: null, lon: null, city: null };
      }
      buildArcs();
      renderAll();
    });
  }

  function selectNode(key) {
    state.selected = key;
    renderNodeList();
    renderDetail();
    if (key) {
      var n = nodeByKey[key];
      if (n && n.geo.lat !== null) {
        var ang = focusAngles(n.geo.lat, n.geo.lon);
        animateTo(ang.a, ang.b);
      }
    }
  }

  function switchNetwork(id) {
    applyNetwork(id);
    buildArcs();
    renderAll();
    if (state.view === 'history') renderHistory();
    var sel = document.getElementById('netSel');
    if (sel) sel.value = state.net;
  }

  function buildNetSelect() {
    var sel = document.getElementById('netSel');
    if (!sel) return;
    sel.innerHTML = NETWORKS.map(function (n) {
      return '<option value="' + n.id + '">' + esc(n.name) + '</option>';
    }).join('');
    sel.value = state.net;
    sel.addEventListener('change', function () { switchNetwork(sel.value); });
  }

  function renderAll() {
    renderMetrics();
    renderFilters();
    renderNodeList();
    renderLegend();
    renderScopeBar();
    renderTray();
    renderDetail();
    renderStatus();
  }

  /* 实时模式：这一帧里所有边被多少个来源上报过（去重前的原始条数） */
  function rawReportCount() {
    var n = 0;
    state.edges.forEach(function (e) { n += (e.srcs || []).length || 1; });
    return n;
  }

  function renderStatus() {
    var enhanced = statNodes().filter(function (n) { return n.enhanced; }).length;
    var ls = liveMode ? state.liveStatus : null;
    setText(document.getElementById('stSource'), T('st.source', {
      v: ls && state.liveSource && state.liveSource.topology ? state.liveSource.topology : 'peer-center'
    }));
    setText(document.getElementById('stEnhanced'), T('st.enhanced', { a: enhanced, b: statNodes().length }));
    setText(document.getElementById('stPoll'), T('st.poll', { v: state.poll / 1000 }));
    var size = (document.getElementById('setSize') && document.getElementById('setSize').value) || '512';
    var used = ls && ls.store ? (ls.store.sizeBytes / 1048576).toFixed(1) + ' MB' : '38.2 MB';
    setText(document.getElementById('stStore'), T('st.store', { a: used, b: size + ' MB' }));
    setText(document.getElementById('stUpdate'), T('st.update', { v: T('st.just') }));
    renderHelp();
  }

  /* ================================================================
   * 帮助视图：把实测到的值填进示例命令，避免用户照抄占位符
   * ================================================================ */

  function shadowPublicIPv4() {
    var out = [];
    state.nodes.forEach(function (n) {
      if (!n.self || !n.publicIps) return;
      n.publicIps.forEach(function (ip) {
        if (ip && ip.indexOf(':') < 0 && out.indexOf(ip) < 0) out.push(ip);
      });
    });
    return out;
  }

  /* ---------- 客户机平台分栏 + Shadow 侧登记 ---------- */

  var enhOs = 'linux';   // linux | wingui | wincmd
  var enhData = {
    list: [], source: 'startup', errors: {}, testing: {}, results: {}, loaded: false,
    fresh: {}   // 刚登记、还没等到下一轮采集的地址：先显示「待采集」，别误报「可读」
  };

  function enhApi() { return liveMode ? window.__shadowLiveEnhanced : null; }

  function enhSetErr(msg) {
    var el = document.getElementById('enhErr');
    if (el) el.textContent = msg || '';
  }

  // 全量采集（含增强节点告警）每 5 秒一轮，登记完隔一会儿回读两次状态
  function enhRefreshSoon() {
    setTimeout(refreshEnhanced, 4000);
    setTimeout(refreshEnhanced, 9000);
  }

  function enhApply(res, fallbackList) {
    enhData.list = (res && res.list) || fallbackList || [];
    enhData.source = (res && res.source) || 'ui';
    enhData.loaded = true;
    renderEnhList();
  }

  function refreshEnhanced() {
    var api = enhApi();
    if (!api) { renderEnhList(); return; }
    api.load().then(function (res) {
      enhData.list = (res && res.list) || [];
      enhData.source = (res && res.source) || 'startup';
      enhData.errors = (res && res.errors) || {};
      enhData.fresh = {};
      enhData.loaded = true;
      renderEnhList();
    }).catch(function () {});
  }

  function enhSave(list) {
    var api = enhApi();
    if (!api) { enhSetErr(T('help.reg.demo')); return; }
    enhSetErr('');
    var prev = enhData.list.slice();
    api.save(list).then(function (res) {
      enhApply(res, list);
      // 新出现的地址（后端可能做了归一）先记成「待采集」，等下一轮再判状态
      enhData.list.forEach(function (a) {
        if (prev.indexOf(a) < 0) enhData.fresh[a] = true;
      });
      renderEnhList();
      enhRefreshSoon();
    }).catch(function (e) {
      enhSetErr(T('help.reg.err.save') + '：' + e.message);
    });
  }

  function enhAdd() {
    var input = document.getElementById('enhAddr');
    if (!input) return;
    var v = (input.value || '').trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    if (!/^\[?[^\s,\]]+\]?:\d{1,5}$/.test(v)) {
      enhSetErr(T('help.reg.err.format'));
      return;
    }
    for (var i = 0; i < enhData.list.length; i++) {
      if (enhData.list[i] === v) { enhSetErr(T('help.reg.err.dup')); return; }
    }
    enhSetErr('');
    enhSave(enhData.list.concat([v]));
    input.value = '';
  }

  function enhRemove(addr) {
    delete enhData.results[addr];
    enhSave(enhData.list.filter(function (a) { return a !== addr; }));
  }

  function enhTest(addr) {
    var api = enhApi();
    if (!api) { enhSetErr(T('help.reg.demo')); return; }
    enhData.testing[addr] = true;
    renderEnhList();
    api.probe(addr).then(function (res) {
      enhData.testing[addr] = false;
      enhData.results[addr] = res || { ok: false, error: '—' };
      renderEnhList();
    }).catch(function (e) {
      enhData.testing[addr] = false;
      enhData.results[addr] = { ok: false, error: e.message };
      renderEnhList();
    });
  }

  function enhReset() {
    var api = enhApi();
    if (!api) { enhSetErr(T('help.reg.demo')); return; }
    enhSetErr('');
    api.reset().then(function (res) {
      enhData.results = {};
      enhData.errors = {};
      enhData.fresh = {};
      enhApply(res, []);
      enhRefreshSoon();
    }).catch(function (e) {
      enhSetErr(T('help.reg.err.save') + '：' + e.message);
    });
  }

  function renderEnhList() {
    var box = document.getElementById('enhList');
    if (!box) return;
    renderGuarded(box, renderEnhListNow);
  }

  function renderEnhListNow() {
    var box = document.getElementById('enhList');
    if (!box) return;
    setText(document.getElementById('enhSource'),
      T(enhData.source === 'ui' ? 'help.reg.src.ui' : 'help.reg.src.env'));

    if (!enhData.list.length) {
      setHTML(box, '<div class="reg-empty">' + esc(T('help.reg.empty')) + '</div>');
      return;
    }

    setHTML(box, enhData.list.map(function (addr) {
      var cls = 'info', label = T('help.reg.pending'), msg = '';
      var res = enhData.results[addr];
      var err = enhData.errors[addr];
      if (enhData.testing[addr]) {
        label = T('help.reg.testing');
      } else if (res) {
        if (res.ok) {
          cls = 'ok'; label = T('help.reg.ok');
          msg = (res.hostname ? res.hostname + ' · ' : '') + (res.peers || 0) + ' · ' + (res.ms || 0) + 'ms';
        } else {
          cls = 'err'; label = T('help.reg.fail'); msg = res.error || '';
        }
      } else if (enhData.fresh[addr] || !enhData.loaded) {
        // 刚登记，等下一轮采集
      } else if (err) {
        cls = 'err'; label = T('help.reg.fail'); msg = err;
      } else {
        cls = 'ok'; label = T('help.reg.ok');   // 上一轮采集没有报错 = 读到了
      }
      return '<div class="reg-row">' +
        '<span class="reg-addr num">' + esc(addr) + '</span>' +
        '<span class="tag ' + cls + '">' + esc(label) + '</span>' +
        '<span class="reg-msg">' + esc(msg) + '</span>' +
        '<button class="btn text" data-act="test" data-addr="' + esc(addr) + '">' + esc(T('help.reg.test')) + '</button>' +
        '<button class="btn text" data-act="del" data-addr="' + esc(addr) + '">' + esc(T('help.reg.del')) + '</button>' +
        '</div>';
    }).join(''));
  }

  function bindEnh() {
    var tabs = document.getElementById('enhTabs');
    if (tabs) {
      tabs.addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('[data-os]') : null;
        if (!b) return;
        enhOs = b.getAttribute('data-os');
        renderHelp();
      });
    }
    var add = document.getElementById('enhAdd');
    if (add) add.addEventListener('click', enhAdd);
    var input = document.getElementById('enhAddr');
    if (input) {
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); enhAdd(); }
      });
    }
    var reset = document.getElementById('enhReset');
    if (reset) reset.addEventListener('click', enhReset);
    var list = document.getElementById('enhList');
    if (list) {
      list.addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('[data-act]') : null;
        if (!b) return;
        var addr = b.getAttribute('data-addr');
        if (b.getAttribute('data-act') === 'test') enhTest(addr);
        else enhRemove(addr);
      });
    }
  }

  function renderHelp() {
    var ips = shadowPublicIPv4();
    var ip = ips.length ? ips[0] : '<SHADOW_IP>';
    var code1 = document.getElementById('enhCode1');
    var code2 = document.getElementById('enhCode2');
    var note1 = document.getElementById('enhNote1');
    var note2 = document.getElementById('enhNote2');

    var c1 = '', c2 = '';
    if (enhOs === 'wingui') {
      // GUI 里是点开关，没有命令可抄；白名单只能用环境变量补
      c2 = 'setx ET_RPC_PORTAL_WHITELIST ' + ip + '/32\n' +
           'setx /M ET_RPC_PORTAL_WHITELIST ' + ip + '/32';
    } else {
      var bin = enhOs === 'wincmd' ? 'easytier-core.exe' : 'easytier-core';
      c1 = bin + ' … -r 0.0.0.0:15888';
      c2 = bin + ' … -r 0.0.0.0:15888 --rpc-portal-whitelist ' + ip + '/32';
    }
    if (code1) { setText(code1, c1); code1.hidden = !c1; }
    setText(code2, c2);
    setText(note1, T('help.enh.n1.' + enhOs));
    setText(note2, T('help.enh.n2.' + enhOs));

    setText(document.getElementById('helpSelfIps'), ips.length ? ips.join(' · ') : '—');

    var tabs = document.querySelectorAll('#enhTabs [data-os]');
    Array.prototype.forEach.call(tabs, function (b) {
      b.classList.toggle('active', b.getAttribute('data-os') === enhOs);
    });

    var ls = liveMode ? state.liveStatus : null;
    setText(document.getElementById('helpRelay'), ls && ls.relayPolicy ? ls.relayPolicy : (liveMode ? '—' : 'off'));

    renderEnhList();
  }

  /* ================================================================
   * 位置弹窗
   * ================================================================ */

  var locKey = null;

  function openLocationModal(key) {
    locKey = key;
    var n = nodeByKey[key];
    document.getElementById('locNode').value = n.hostname + '（' + n.ipv4 + '）';
    document.getElementById('locCity').value = n.geo.city || '';
    document.getElementById('locLat').value = n.geo.lat === null ? '' : n.geo.lat;
    document.getElementById('locLon').value = n.geo.lon === null ? '' : n.geo.lon;
    document.getElementById('locLatErr').textContent = '';
    document.getElementById('locLonErr').textContent = '';
    document.getElementById('locMask').classList.add('open');
    document.getElementById('locCity').focus();
  }

  function closeLocationModal() {
    document.getElementById('locMask').classList.remove('open');
    locKey = null;
  }

  function saveLocation() {
    var city = document.getElementById('locCity').value.trim();
    var lat = parseFloat(document.getElementById('locLat').value);
    var lon = parseFloat(document.getElementById('locLon').value);
    var ok = true;
    document.getElementById('locLatErr').textContent = '';
    document.getElementById('locLonErr').textContent = '';
    if (isNaN(lat) || lat < -90 || lat > 90) {
      document.getElementById('locLatErr').textContent = T('err.lat');
      ok = false;
    }
    if (isNaN(lon) || lon < -180 || lon > 180) {
      document.getElementById('locLonErr').textContent = T('err.lon');
      ok = false;
    }
    if (!ok) return;
    if (!city) { document.getElementById('locLatErr').textContent = T('err.city'); return; }

    var n = nodeByKey[locKey];
    n.geo = { source: 'custom', lat: lat, lon: lon, city: city };
    if (liveMode && window.__shadowLiveSaveLocation) window.__shadowLiveSaveLocation(locKey, lat, lon, city);
    closeLocationModal();
    buildArcs();
    renderAll();
    selectNode(n.key);
  }

  /* ================================================================
   * 历史视图
   * ================================================================ */

  function drawLineChart(canvasId, series, color, unit) {
    var c = document.getElementById(canvasId);
    if (!c) return;
    var rect = c.getBoundingClientRect();
    var w = Math.max(200, rect.width), h = 200, dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = w * dpr; c.height = h * dpr;
    var g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    var padL = 48, padR = 12, padT = 12, padB = 24;
    var pw = w - padL - padR, ph = h - padT - padB;
    var max = Math.max.apply(null, series) * 1.15 || 1;

    g.strokeStyle = 'rgba(0, 229, 255, 0.10)';
    g.lineWidth = 1;
    g.font = '12px ' + font();
    g.fillStyle = '#5B82B0';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (var i = 0; i <= 4; i++) {
      var y = padT + ph * i / 4;
      g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke();
      var v = max * (1 - i / 4);
      g.fillText(v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(0), padL - 8, y);
    }

    // 面积渐变
    var area = g.createLinearGradient(0, padT, 0, padT + ph);
    area.addColorStop(0, color + '55');
    area.addColorStop(1, color + '00');
    g.beginPath();
    for (var k2 = 0; k2 < series.length; k2++) {
      var x2 = padL + pw * k2 / (series.length - 1);
      var y2 = padT + ph * (1 - series[k2] / max);
      if (k2 === 0) g.moveTo(x2, y2); else g.lineTo(x2, y2);
    }
    g.lineTo(padL + pw, padT + ph);
    g.lineTo(padL, padT + ph);
    g.closePath();
    g.fillStyle = area;
    g.fill();

    g.strokeStyle = color;
    g.lineWidth = 1.6;
    g.shadowColor = color;
    g.shadowBlur = 8;
    g.beginPath();
    for (var k = 0; k < series.length; k++) {
      var x = padL + pw * k / (series.length - 1);
      var yy = padT + ph * (1 - series[k] / max);
      if (k === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    g.shadowBlur = 0;

    g.fillStyle = '#5B82B0';
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillText(T('h.timeaxis'), w / 2, h - 18);
    g.textAlign = 'left';
    g.fillText(unit, padL, 2);
  }

  function renderHistory() {
    if (liveMode && window.__shadowLiveRenderHistory) { window.__shadowLiveRenderHistory(); return; }
    var ranges = [{ id: '1h', name: T('r.1h') }, { id: '24h', name: T('r.24h') }, { id: '7d', name: T('r.7d') }];
    var box = document.getElementById('rangeFilters');
    if (setHTML(box, ranges.map(function (r) {
      return '<button class="chip' + (state.range === r.id ? ' active' : '') + '" data-range="' + r.id + '">' + esc(r.name) + '</button>';
    }).join(''))) box.querySelectorAll('.chip').forEach(function (b) {
      b.addEventListener('click', function () { state.range = b.getAttribute('data-range'); renderHistory(); });
    });

    var n = state.range === '1h' ? 60 : (state.range === '24h' ? 96 : 168);
    var traffic = [], latency = [];
    var base = totalRate() / 1e6;
    var seed = hashStr(state.net) % 17;
    for (var i = 0; i < n; i++) {
      var w = Math.sin((i + seed) / 7) * 0.25 + Math.sin((i + seed) / 23) * 0.15;
      traffic.push(Math.max(1, base * (0.8 + w)));
      latency.push(24 + seed + Math.sin((i + seed) / 9) * 6 + (i % 17 === 0 ? 12 : 0));
    }
    drawLineChart('chartTraffic', traffic, '#2DD4BF', 'Mbps');
    drawLineChart('chartLatency', latency, '#60A5FA', 'ms');

    var es = statEdges();
    var dist = LINK_TYPES.map(function (t) {
      var c = es.filter(function (e) { return linkStyle(e).id === t.id; }).length;
      return { name: linkName(t.id), color: t.color, count: c };
    }).filter(function (d) { return d.count > 0; });
    var total = Math.max(1, es.length);
    setHTML(document.getElementById('linkTypeDist'), dist.map(function (d) {
      var pct = Math.round(d.count / total * 100);
      return '<div style="margin-bottom:12px">' +
        '<div style="display:flex;justify-content:space-between;font-size:12px;color:#8FB4DE;margin-bottom:4px">' +
        '<span>' + esc(d.name) + '</span><span class="num">' + d.count + ' · ' + pct + '%</span></div>' +
        '<div style="height:8px;background:rgba(0,229,255,0.08);border-radius:2px;overflow:hidden">' +
        '<div style="height:100%;width:' + pct + '%;background:' + d.color + ';box-shadow:0 0 8px ' + d.color + '"></div></div></div>';
    }).join(''));

    var tb = document.querySelector('#uptimeTable tbody');
    setHTML(tb, statNodes().map(function (nd) {
      var pct = nd.online ? (96 + (hashStr(nd.key) % 4)) : 41;
      var hrs = (pct / 100 * (state.range === '7d' ? 168 : 24)).toFixed(1);
      return '<tr><td>' + esc(dispName(nd)) + '</td><td class="right">' + hrs + ' ' + esc(T('unit.hour')) + '</td>' +
        '<td class="right"><span class="tag ' + (pct > 95 ? 'ok' : (pct > 80 ? 'warn' : 'err')) + '">' + pct + '%</span></td></tr>';
    }).join(''));

    renderEvents();
  }

  function renderEvents() {
    var per = 10;
    var start = state.eventsPage * per;
    var page = state.events.slice(start, start + per);
    setHTML(document.querySelector('#eventTable tbody'), page.map(function (ev) {
      // 实时模式下后端直接给文本；演示模式走 i18n 键
      var typeTxt = ev.raw !== undefined ? ev.type : T(ev.typeKey);
      var msgTxt = ev.raw !== undefined ? ev.raw : T(ev.msgKey, ev.vars ? { c: cityName(ev.vars.c) } : null);
      return '<tr><td>' + ev.ts + '</td><td>' + esc(typeTxt) + '</td><td>' + esc(ev.target || '') + '</td>' +
        '<td>' + esc(msgTxt) + '</td></tr>';
    }).join(''));
    setText(document.getElementById('eventCount'), T('h.total', { n: state.events.length }));
    document.getElementById('eventPrev').disabled = state.eventsPage === 0;
    document.getElementById('eventNext').disabled = start + per >= state.events.length;
  }

  /* ================================================================
   * 视图切换与全局事件
   * ================================================================ */

  /* 设置页分组导航：滚动到卡片并高亮 */
  function focusSettingSection(id) {
    var el = document.getElementById(id);
    if (!el) return;
    var scroller = document.querySelector('#view-settings .view-scroll');
    if (scroller) {
      var top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 12;
      try { scroller.scrollTo({ top: top, behavior: 'smooth' }); } catch (e) { scroller.scrollTop = top; }
    }
    var items = document.querySelectorAll('#setNav [data-sec]');
    Array.prototype.forEach.call(items, function (b) {
      b.classList.toggle('active', b.getAttribute('data-sec') === id);
    });
  }

  /* 滚动时跟着高亮当前所在分组 */
  function syncSettingNav() {
    var scroller = document.querySelector('#view-settings .view-scroll');
    if (!scroller) return;
    var base = scroller.getBoundingClientRect().top;
    var best = null;
    document.querySelectorAll('#setNav [data-sec]').forEach(function (b) {
      var el = document.getElementById(b.getAttribute('data-sec'));
      if (!el) return;
      var d = el.getBoundingClientRect().top - base;
      if (d <= 80 && (!best || d > best.d)) best = { id: b.getAttribute('data-sec'), d: d };
    });
    if (!best) return;
    document.querySelectorAll('#setNav [data-sec]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-sec') === best.id);
    });
  }

  function setView(v) {
    state.view = v;
    document.querySelectorAll('.view').forEach(function (el) { el.classList.remove('active'); });
    document.getElementById('view-' + v).classList.add('active');
    document.querySelectorAll('#nav button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === v);
    });
    if (v === 'globe') { resize(); }
    if (v === 'history') { renderHistory(); }
    if (v === 'help' || v === 'settings') { renderHelp(); refreshEnhanced(); }
  }

  /* ---------- 静态文案（data-i18n） ---------- */

  function applyStaticI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = T(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-ph]').forEach(function (el) {
      el.setAttribute('placeholder', T(el.getAttribute('data-i18n-ph')));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      el.setAttribute('aria-label', T(el.getAttribute('data-i18n-aria')));
    });
    document.documentElement.lang = lang();
    document.documentElement.dir = I18N.rtl[lang()] ? 'rtl' : 'ltr';
    document.body.classList.toggle('rtl', !!I18N.rtl[lang()]);
  }

  function setLanguage(code) {
    if (I18N.langs.indexOf(code) < 0) code = 'zh';
    window.__SHADOW_LANG__ = code;
    try { localStorage.setItem('shadow.lang', code); } catch (e) {}
    invalidateHtml();
    applyStaticI18n();
    renderBeatHead();
    renderAll();
    if (state.view === 'history') renderHistory();
    var sel = document.getElementById('langSel');
    if (sel) sel.value = code;
    var sel2 = document.getElementById('setLang');
    if (sel2) sel2.value = code;
  }

  function buildLangSelects() {
    ['langSel', 'setLang'].forEach(function (id) {
      var sel = document.getElementById(id);
      if (!sel) return;
      sel.innerHTML = I18N.langs.map(function (l) {
        return '<option value="' + l + '">' + I18N.labels[l] + '</option>';
      }).join('');
      sel.value = lang();
      sel.addEventListener('change', function () { setLanguage(sel.value); });
    });
  }

  function renderBeatHead() {
    var f = document.getElementById('beatFold');
    if (f) f.textContent = T(state.beatFold ? 'beat.expand' : 'beat.fold');
    beatSig = '';
  }

  function bindUI() {
    document.querySelectorAll('#nav button').forEach(function (b) {
      b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
    });

    // 设置页左侧分组导航：点一下滚到对应卡片，并高亮当前分组
    var setNav = document.getElementById('setNav');
    if (setNav) {
      setNav.addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('[data-sec]') : null;
        if (!b) return;
        focusSettingSection(b.getAttribute('data-sec'));
      });
    }
    var scroller = document.querySelector('#view-settings .view-scroll');
    if (scroller) {
      scroller.addEventListener('scroll', function () {
        if (setNav.__t) return;
        setNav.__t = setTimeout(function () { setNav.__t = 0; syncSettingNav(); }, 120);
      });
    }
    var go = document.getElementById('helpGoSettings');
    if (go) {
      go.addEventListener('click', function () { setView('settings'); focusSettingSection('secEnh'); });
    }

    document.getElementById('search').addEventListener('input', function (e) {
      state.search = e.target.value.trim();
      renderNodeList();
    });

    document.getElementById('userBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      document.getElementById('userMenu').classList.toggle('open');
    });
    document.addEventListener('click', function () {
      document.getElementById('userMenu').classList.remove('open');
    });
    document.querySelector('#userMenu [data-action="logout"]').addEventListener('click', function () {
      state.loggedIn = false;
      document.getElementById('loginMask').classList.add('open');
    });

    document.getElementById('loginBtn').addEventListener('click', function () {
      var u = document.getElementById('loginUser').value.trim();
      var p = document.getElementById('loginPass').value;
      if (!u || !p) { document.getElementById('loginErr').textContent = T('l.err.empty'); return; }
      document.getElementById('loginErr').textContent = '';
      document.getElementById('loginPass').value = '';
      state.loggedIn = true;
      document.getElementById('loginMask').classList.remove('open');
    });
    document.getElementById('loginPass').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('loginBtn').click();
    });

    // 弹窗四种关闭方式：遮罩 / Esc / 关闭按钮 / 取消
    document.getElementById('locClose').addEventListener('click', closeLocationModal);
    document.getElementById('locCancel').addEventListener('click', closeLocationModal);
    document.getElementById('locSave').addEventListener('click', saveLocation);
    document.getElementById('locClear').addEventListener('click', function () {
      if (!locKey) return;
      var n = nodeByKey[locKey];
      if (n.publicIps.length) {
        n.geo = { source: 'ip', lat: n.geo.lat, lon: n.geo.lon, city: n.geo.city };
      } else {
        n.geo = { source: 'unknown', lat: null, lon: null, city: null };
      }
      closeLocationModal();
      buildArcs();
      renderAll();
    });
    document.getElementById('locMask').addEventListener('click', function (e) {
      if (e.target.id === 'locMask') closeLocationModal();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (document.getElementById('locMask').classList.contains('open')) { closeLocationModal(); return; }
        if (state.selected) selectNode(null);
      }
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT') {
        e.preventDefault();
        document.getElementById('search').focus();
      }
      if (e.key === 'h' || e.key === 'H') setView(state.view === 'history' ? 'globe' : 'history');
    });

    // 设置
    document.getElementById('setSplit').addEventListener('change', function (e) {
      state.split = e.target.checked; buildArcs(); renderLegend();
    });
    document.getElementById('setRotate').addEventListener('change', function (e) {
      state.autoRotate = e.target.checked;
    });
    document.getElementById('setBeat').addEventListener('input', function (e) {
      state.beat = Math.max(1, Math.min(10, parseFloat(e.target.value) || 2.4));
      buildArcs();
    });
    var sm = document.getElementById('setSlowmo');
    if (sm) {
      sm.value = state.slowmo;
      sm.addEventListener('input', function () {
        state.slowmo = Math.max(1, Math.min(60, parseFloat(sm.value) || 10));
        buildArcs();
      });
    }
    var rh = document.getElementById('setRhythm');
    if (rh) {
      rh.value = state.rhythm;
      rh.addEventListener('change', function () { state.rhythm = rh.value; renderLegend(); });
    }
    var bs = document.getElementById('setBeatStrip');
    if (bs) {
      bs.checked = state.beatStrip;
      bs.addEventListener('change', function () { state.beatStrip = bs.checked; beatSig = ''; });
    }
    var bf = document.getElementById('beatFold');
    if (bf) {
      bf.addEventListener('click', function () {
        state.beatFold = !state.beatFold;
        renderBeatHead();
      });
    }
    var rpz = document.getElementById('setRipple');
    if (rpz) {
      rpz.checked = state.ripple;
      rpz.addEventListener('change', function () { state.ripple = rpz.checked; });
    }
    document.getElementById('setPoll').addEventListener('change', function (e) {
      state.poll = parseInt(e.target.value, 10);
      renderStatus();
    });
    document.getElementById('setWebPort').addEventListener('input', function (e) {
      state.webPort = Math.max(1, Math.min(65535, parseInt(e.target.value, 10) || 8787));
    });
    document.getElementById('setRpcPort').addEventListener('input', function (e) {
      state.rpcPort = Math.max(1, Math.min(65535, parseInt(e.target.value, 10) || 15888));
    });
    var hm = document.getElementById('setHeartMode');
    if (hm) {
      hm.value = state.heartMode;
      hm.addEventListener('change', function () { state.heartMode = hm.value; });
    }
    var pm = document.getElementById('setParticleMode');
    if (pm) {
      pm.value = state.particleMode;
      pm.addEventListener('change', function () { state.particleMode = pm.value; renderLegend(); });
    }
    var td = document.getElementById('setTide');
    if (td) {
      td.value = state.tideScale;
      var tdOut = document.getElementById('setTideVal');
      var syncTide = function () {
        state.tideScale = Math.max(0.2, Math.min(2, parseFloat(td.value) || 1));
        if (tdOut) tdOut.textContent = '×' + state.tideScale.toFixed(2);
      };
      td.addEventListener('input', syncTide);
      syncTide();
    }
    var ts = document.getElementById('setTexSize');
    if (ts) {
      ts.value = String(state.texSize);
      ts.addEventListener('change', function () { applyTexSize(parseInt(ts.value, 10) || 4096); });
    }

    document.getElementById('setSave').addEventListener('click', function () {
      document.getElementById('stStore').textContent = T('st.store', {
        a: '38.2 MB', b: (document.getElementById('setSize').value || '—') + ' MB'
      });
      document.getElementById('stSource').textContent = T('st.source', { v: 'peer-center' });
      flash(document.getElementById('setSave'), T('s.saved'));
    });
    document.getElementById('setReset').addEventListener('click', function () {
      document.getElementById('setDays').value = 7;
      document.getElementById('setSize').value = 512;
      document.getElementById('setPoll').value = '1000';
      document.getElementById('setBeat').value = 2.4;
      var sm2 = document.getElementById('setSlowmo'); if (sm2) sm2.value = 10;
      document.getElementById('setWebPort').value = 8787;
      document.getElementById('setRpcPort').value = 15888;
      document.getElementById('setSplit').checked = false;
      document.getElementById('setRotate').checked = false;
      state.split = false; state.autoRotate = false; state.beat = 2.4; state.slowmo = 10; state.poll = 1000;
      state.rhythm = 'comet'; state.ripple = true; state.beatStrip = true; state.beatFold = false;
      var bs2 = document.getElementById('setBeatStrip'); if (bs2) bs2.checked = true;
      renderBeatHead();
      state.webPort = 8787; state.rpcPort = 15888;
      state.heartMode = 'B'; state.particleMode = 'solid-diff'; state.tideScale = 1;
      var hm2 = document.getElementById('setHeartMode'); if (hm2) hm2.value = 'B';
      var td2 = document.getElementById('setTide'); if (td2) td2.value = 1;
      var tdo2 = document.getElementById('setTideVal'); if (tdo2) tdo2.textContent = '×1.00';
      var pm2 = document.getElementById('setParticleMode'); if (pm2) pm2.value = 'solid-diff';
      var rh2 = document.getElementById('setRhythm'); if (rh2) rh2.value = 'comet';
      var rp2 = document.getElementById('setRipple'); if (rp2) rp2.checked = true;
      var ts2 = document.getElementById('setTexSize'); if (ts2) ts2.value = '4096';
      applyTexSize(4096);
      buildArcs(); renderLegend(); renderStatus();
    });

    document.getElementById('eventPrev').addEventListener('click', function () {
      if (state.eventsPage > 0) { state.eventsPage--; renderEvents(); }
    });
    document.getElementById('eventNext').addEventListener('click', function () {
      if ((state.eventsPage + 1) * 10 < state.events.length) { state.eventsPage++; renderEvents(); }
    });

    window.addEventListener('resize', function () {
      resize();
      if (state.view === 'history') renderHistory();
    });
  }

  function flash(btn, text) {
    var old = btn.textContent;
    btn.textContent = text;
    btn.disabled = true;
    setTimeout(function () { btn.textContent = old; btn.disabled = false; }, 1200);
  }

  /* ================================================================
   * 实时数据模拟（原型用）
   * ================================================================ */

  function tick() {
    if (liveMode) return;      // 实时模式：数据由后端推来，不再本地抖动
    state.edges.forEach(function (e) {
      if (e.rateAB === null) return;
      var j = 0.94 + Math.random() * 0.12;
      var j2 = 0.94 + Math.random() * 0.12;
      e.rateAB = Math.max(0, e.rateAB * j);
      e.rateBA = Math.max(0, e.rateBA * j2);
      if (e.pktsAB) e.pktsAB = Math.max(1, e.pktsAB * j);
      if (e.pktsBA) e.pktsBA = Math.max(1, e.pktsBA * j2);
      e.latency = Math.max(0.5, e.latency * (0.97 + Math.random() * 0.06));
    });
    arcs.forEach(function (a) {
      if (!a || !a.particles) return;
      a.particles.forEach(function (pt) {
        pt.rate = pt.dir === 'AB' ? a.edge.rateAB : a.edge.rateBA;
      });
    });
    if (state.view === 'globe') { renderMetrics(); }
    setText(document.getElementById('stUpdate'), T('st.update', { v: T('st.just') }));
  }

  function clockTick() {
    var d = new Date();
    var p = function (v) { return (v < 10 ? '0' : '') + v; };
    setText(document.getElementById('clock'), p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()));
  }

  /* ================================================================
   * 启动
   * ================================================================ */

  function boot() {
    var saved = null;
    try { saved = localStorage.getItem('shadow.lang'); } catch (e) {}
    window.__SHADOW_LANG__ = saved && I18N.langs.indexOf(saved) >= 0 ? saved : 'zh';

    applyNetwork(state.net);
    initGlobe();
    bindContextRecovery();
    ribbonReadyAt = performance.now() + 1500;
    buildArcs();
    buildLangSelects();
    buildNetSelect();
    bindUI();
    bindEnh();
    bindSelectionGuard();
    applyStaticI18n();
    renderBeatHead();
    renderAll();
    clockTick();
    setInterval(clockTick, 1000);
    setInterval(tick, state.poll);
    if (/[?&]login=1/.test(location.search)) {
      state.loggedIn = false;
      document.getElementById('loginMask').classList.add('open');
    }
    requestAnimationFrame(frame);
  }

  window.__shadow = {
    setHTML: setHTML, setText: setText, flushPending: flushPending,
    state: state, view: view, project: project, rotate: rotate,
    latLonToVec: latLonToVec, R: R, setLanguage: setLanguage, arcs: function () { return arcs; },
    buildLandCanvas: buildLandCanvas, applyTexSize: applyTexSize, switchNetwork: switchNetwork,
    computeImportance: computeImportance, buildArcs: buildArcs,
    applyLive: applyLive, setLive: setLive, renderAll: renderAll, renderLegend: renderLegend,
    drawLineChart: drawLineChart, renderEvents: renderEvents,
    renderHistory: renderHistory, setView: setView, renderStatus: renderStatus,
    renderHelp: renderHelp, refreshEnhanced: refreshEnhanced,
    _dbgRenderer: function () { return renderer; }, focusAngles: focusAngles
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
