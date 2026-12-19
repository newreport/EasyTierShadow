// 焦点回归：实时帧重绘面板时，输入框焦点 / 光标 / 已输入内容不能被冲掉
// 用法：SHADOW_PASS=<密码> node focuscheck.js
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
  const p = await (await b.newContext({ viewport: { width: 1600, height: 940 } })).newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await p.goto(BASE, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  if (await p.evaluate(() => document.getElementById('loginMask').classList.contains('open'))) {
    await p.fill('#loginUser', USER);
    await p.fill('#loginPass', PASS);
    await p.click('#loginBtn');
    await p.waitForTimeout(3000);
  }
  await p.waitForTimeout(2500);

  // 1) 顶部搜索框：边打字边等实时帧
  await p.click('#search');
  await p.keyboard.type('1', { delay: 60 });
  await p.waitForTimeout(1800);                       // 期间至少 4 帧实时更新
  const search = await p.evaluate(() => ({
    active: document.activeElement && document.activeElement.id,
    value: document.getElementById('search').value
  }));
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(400);

  // 2) 节点详情里的别名输入框
  const row = await p.$('.node-row[data-key]');
  if (!row) throw new Error('没有可选节点');
  await row.click();
  await p.waitForTimeout(1200);
  await p.click('#aliasInput');
  await p.waitForTimeout(200);
  const before = await p.evaluate(() => document.activeElement && document.activeElement.id);
  await p.keyboard.type('焦点回归', { delay: 80 });
  await p.waitForTimeout(2500);                       // 实时帧继续刷
  const alias = await p.evaluate(() => {
    const el = document.getElementById('aliasInput');
    const ae = document.activeElement;
    return {
      exists: !!el,
      active: ae && ae.id,
      value: el ? el.value : null,
      sameNode: !!(el && ae === el)
    };
  });

  // 3) 失焦后应该补一次重绘，别名落到列表里
  await p.evaluate(() => document.activeElement && document.activeElement.blur());
  await p.waitForTimeout(1500);
  const after = await p.evaluate(() => {
    const el = document.getElementById('aliasInput');
    return { value: el ? el.value : null, listHasAlias: /焦点回归/.test(document.getElementById('nodeList').textContent) };
  });

  // 清掉测试别名，别污染真实数据
  await p.fill('#aliasInput', '');
  await p.evaluate(() => {
    const el = document.getElementById('aliasInput');
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(800);

  console.log(JSON.stringify({ search, before, alias, after, errs }, null, 1));
  await b.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
