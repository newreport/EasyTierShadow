// 帮助视图验证：登录 → 帮助页截图 → 语言切换 → 手工定位弹窗
// 用法：SHADOW_PASS='<密码>' node shot8.js
const { chromium } = require('playwright-core');
const path = require('path'); const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'prototype', 'shots');
const BASE = process.env.SHADOW_URL || 'http://127.0.0.1:8787';
const USER = process.env.SHADOW_USER || 'admin';
const PASS = process.env.SHADOW_PASS || '';
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));

(async () => {
  const b = await chromium.launch({ executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 2 })).newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  p.on('response', r => { if (r.status() >= 400) errs.push('http ' + r.status() + ' ' + r.url()); });

  await p.goto(BASE, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  if (await p.evaluate(() => document.getElementById('loginMask').classList.contains('open'))) {
    await p.fill('#loginUser', USER);
    await p.fill('#loginPass', PASS);
    await p.click('#loginBtn');
    await p.waitForTimeout(3000);
  }
  await p.waitForTimeout(3500);

  // ---- 帮助视图 ----
  await p.click('#nav button[data-view="help"]');
  await p.waitForTimeout(1200);
  const help = await p.evaluate(() => ({
    cards: document.querySelectorAll('#view-help .card').length,
    steps: document.querySelectorAll('#view-help .help-step').length,
    tabs: Array.from(document.querySelectorAll('#enhTabs [data-os]')).map(x => x.getAttribute('data-os')),
    code1: document.getElementById('enhCode1').textContent,
    code2: document.getElementById('enhCode2').textContent,
    selfIps: document.getElementById('helpSelfIps').textContent,
    registered: Array.from(document.querySelectorAll('#enhList .reg-row .reg-addr')).map(x => x.textContent),
    source: document.getElementById('enhSource').textContent,
    relay: document.getElementById('helpRelay').textContent,
    navButtons: Array.from(document.querySelectorAll('#nav button')).map(x => x.getAttribute('data-view'))
  }));
  console.log('help', JSON.stringify(help, null, 1));
  await p.screenshot({ path: path.join(OUT, '90-help.png'), fullPage: false });

  // 滚到底部截一张
  await p.evaluate(() => { const s = document.querySelector('#view-help .view-scroll'); s.scrollTop = s.scrollHeight; });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, '91-help-bottom.png') });

  // ---- 英文 ----
  await p.evaluate(() => window.__shadow.setLanguage('en'));
  await p.waitForTimeout(600);
  const en = await p.evaluate(() => ({
    title: document.querySelector('#view-help .card-title').textContent,
    step: document.querySelector('#view-help .help-step-t').textContent
  }));
  console.log('en', JSON.stringify(en));
  await p.screenshot({ path: path.join(OUT, '92-help-en.png') });
  await p.evaluate(() => window.__shadow.setLanguage('zh'));
  await p.waitForTimeout(400);

  // ---- 手工定位：待定位托盘 → 弹窗 → 保存 ----
  await p.click('#nav button[data-view="globe"]');
  await p.waitForTimeout(1500);
  const tray = await p.evaluate(() => ({
    hidden: document.getElementById('tray').hidden,
    items: Array.from(document.querySelectorAll('#trayItems .tray-item')).map(x => x.textContent)
  }));
  console.log('tray', JSON.stringify(tray));
  if (tray.items.length) {
    await p.click('#trayItems .tray-item');
    await p.waitForTimeout(700);
    await p.screenshot({ path: path.join(OUT, '93-loc-modal.png') });
    await p.fill('#locCity', '测试城市');
    await p.fill('#locLat', '31.23042');
    await p.fill('#locLon', '121.47370');
    await p.click('#locSave');
    await p.waitForTimeout(2500);
    const after = await p.evaluate(() => {
      const st = window.__shadow.state;
      return {
        custom: st.nodes.filter(n => n.geo && n.geo.source === 'custom').map(n => ({ h: n.hostname, c: n.geo.city, lat: n.geo.lat, lon: n.geo.lon })),
        trayItems: Array.from(document.querySelectorAll('#trayItems .tray-item')).map(x => x.textContent)
      };
    });
    console.log('after save', JSON.stringify(after));
    await p.waitForTimeout(4000);
    const persisted = await p.evaluate(() => {
      const st = window.__shadow.state;
      return st.nodes.filter(n => n.geo && n.geo.source === 'custom').map(n => ({ h: n.hostname, c: n.geo.city, lat: n.geo.lat, lon: n.geo.lon }));
    });
    console.log('after ws refresh', JSON.stringify(persisted));
    await p.screenshot({ path: path.join(OUT, '94-after-loc.png') });
  }

  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})();
