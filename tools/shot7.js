// 端到端：后端 + 前端联调（登录 → 实时快照 → 心跳带 → 历史面板）
// 用法：SHADOW_PASS='<密码>' node shot7.js
const { chromium } = require('playwright-core');
const path = require('path'); const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'prototype', 'shots');
const BASE = process.env.SHADOW_URL || 'http://127.0.0.1:8794';
const USER = process.env.SHADOW_USER || 'admin';
const PASS = process.env.SHADOW_PASS || '';
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
(async () => {
  const b = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 2 })).newPage();
  const errs = []; p.on('pageerror', e=>errs.push('pageerror: '+e.message));
  p.on('console', m => { if (m.type()==='error') errs.push('console: '+m.text()); });
  p.on('requestfailed', r => { if (!/favicon/.test(r.url())) errs.push('reqfail: '+r.url()+' '+ (r.failure()||{}).errorText); });
  p.on('response', r => { if (r.status() >= 400) errs.push('http '+r.status()+' '+r.url()); });

  await p.goto(BASE, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);

  const loginOpen = await p.evaluate(()=>document.getElementById('loginMask').classList.contains('open'));
  console.log('login mask open =', loginOpen);
  await p.screenshot({ path: path.join(OUT,'80-live-login.png') });

  if (loginOpen) {
    await p.fill('#loginUser', USER);
    await p.fill('#loginPass', PASS);
    await p.click('#loginBtn');
    await p.waitForTimeout(2500);
  }
  const maskAfter = await p.evaluate(()=>document.getElementById('loginMask').classList.contains('open'));
  console.log('mask after login =', maskAfter);

  // 等实时数据进来
  await p.waitForTimeout(4000);
  const info = await p.evaluate(()=>{
    const S = window.__shadow;
    const st = S.state;
    return {
      net: st.net,
      nodes: st.nodes.length,
      online: st.nodes.filter(n=>n.online).length,
      edges: st.edges.length,
      withFlow: st.edges.filter(e=>e.rateAB!==null||e.rateBA!==null).length,
      geo: st.nodes.filter(n=>n.geo && n.geo.lat!==null).length,
      arcs: S.arcs().filter(Boolean).length,
      beatSub: (document.getElementById('beatSub')||{}).textContent,
      netSel: Array.from(document.getElementById('netSel').options).map(o=>o.value)
    };
  });
  console.log(JSON.stringify(info));
  await p.screenshot({ path: path.join(OUT,'81-live-globe.png') });

  // 切到历史面板
  await p.click('#nav button[data-view="history"]');
  await p.waitForTimeout(2500);
  const hist = await p.evaluate(()=>({
    traffic: document.querySelectorAll('#chartTraffic').length,
    uptimeRows: document.querySelectorAll('#uptimeTable tbody tr').length,
    eventRows: document.querySelectorAll('#eventTable tbody tr').length,
    linkDist: document.getElementById('linkTypeDist').textContent.slice(0,80)
  }));
  console.log('history', JSON.stringify(hist));
  await p.screenshot({ path: path.join(OUT,'82-live-history.png') });

  // 切网络
  await p.click('#nav button[data-view="globe"]');
  await p.waitForTimeout(500);
  const nets = await p.evaluate(()=>Array.from(document.getElementById('netSel').options).map(o=>o.value));
  if (nets.length > 1) {
    await p.selectOption('#netSel', nets[1]);
    await p.waitForTimeout(3500);
    const after = await p.evaluate(()=>({net: window.__shadow.state.net, nodes: window.__shadow.state.nodes.length, edges: window.__shadow.state.edges.length}));
    console.log('switched to', nets[1], JSON.stringify(after));
    await p.screenshot({ path: path.join(OUT,'83-live-net2.png') });
  }

  console.log(errs.length ? ('ERRORS:/n' + errs.join('\n')) : 'NO ERRORS');
  await b.close();
})();
