// 帮助页新结构回归：平台分栏 + 界面登记增强节点
const { chromium } = require('playwright-core');
const path = require('path'); const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'prototype', 'shots');
const BASE = process.env.SHADOW_URL || 'http://127.0.0.1:8787';
const USER = process.env.SHADOW_USER || 'admin';
const PASS = process.env.SHADOW_PASS || '';
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));
const ADDR = '203.0.113.10:15888';

(async () => {
  const b = await chromium.launch({ executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 2 })).newPage();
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

  await p.click('#nav button[data-view="help"]');
  await p.waitForTimeout(1200);

  const tabs = {};
  for (const os of ['linux', 'wingui', 'wincmd']) {
    await p.click('#enhTabs [data-os="' + os + '"]');
    await p.waitForTimeout(400);
    tabs[os] = await p.evaluate(() => ({
      code1: document.getElementById('enhCode1').textContent,
      code1Hidden: document.getElementById('enhCode1').hidden,
      code2: document.getElementById('enhCode2').textContent,
      note1: document.getElementById('enhNote1').textContent.slice(0, 40),
      active: document.querySelector('#enhTabs .chip.active').getAttribute('data-os')
    }));
  }
  console.log('tabs', JSON.stringify(tabs, null, 1));
  await p.click('#enhTabs [data-os="linux"]');
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, '95-help-new.png') });

  // ---- 登记：格式错误 ----
  await p.fill('#enhAddr', '203.0.113.10');
  await p.click('#enhAdd');
  await p.waitForTimeout(300);
  console.log('err.format =', await p.textContent('#enhErr'));

  // ---- 登记：正常添加 ----
  await p.fill('#enhAddr', ADDR);
  await p.click('#enhAdd');
  await p.waitForTimeout(1500);
  console.log('rows after add =', await p.evaluate(() =>
    Array.from(document.querySelectorAll('#enhList .reg-row')).map(r => r.textContent.trim())));
  console.log('source =', await p.textContent('#enhSource'));

  // 等一轮采集，让状态从「待采集」变成「连不上」
  await p.waitForTimeout(12000);
  console.log('row after poll =', await p.evaluate(() => {
    const r = document.querySelector('#enhList .reg-row');
    return r ? { tag: r.querySelector('.tag').textContent, msg: r.querySelector('.reg-msg').textContent } : null;
  }));

  // ---- 测试连接 ----
  await p.click('#enhList [data-act="test"]');
  await p.waitForTimeout(12000);
  console.log('row after test =', await p.evaluate(() => {
    const r = document.querySelector('#enhList .reg-row');
    return r ? { tag: r.querySelector('.tag').textContent, msg: r.querySelector('.reg-msg').textContent } : null;
  }));
  await p.screenshot({ path: path.join(OUT, '96-help-reg.png') });

  // ---- 重复添加 ----
  await p.fill('#enhAddr', ADDR);
  await p.click('#enhAdd');
  await p.waitForTimeout(400);
  console.log('err.dup =', await p.textContent('#enhErr'));

  // ---- 删除 ----
  await p.click('#enhList [data-act="del"]');
  await p.waitForTimeout(1200);
  console.log('rows after del =', await p.evaluate(() => document.querySelectorAll('#enhList .reg-row').length),
    '| empty =', await p.evaluate(() => !!document.querySelector('#enhList .reg-empty')));

  // ---- 恢复为启动配置 ----
  await p.click('#enhReset');
  await p.waitForTimeout(1000);
  console.log('source after reset =', await p.textContent('#enhSource'));

  // ---- 英文界面 ----
  await p.evaluate(() => window.__shadow.setLanguage('en'));
  await p.waitForTimeout(600);
  console.log('en title =', await p.evaluate(() =>
    Array.from(document.querySelectorAll('#view-help .card-title')).map(x => x.textContent)));
  await p.screenshot({ path: path.join(OUT, '97-help-en.png') });
  await p.evaluate(() => window.__shadow.setLanguage('zh'));
  await p.waitForTimeout(400);

  // 输入框焦点不被实时帧冲掉
  await p.fill('#enhAddr', '');
  await p.click('#enhAddr');
  await p.keyboard.type('1.2.3.4:15888');
  await p.waitForTimeout(2500);
  console.log('focus kept =', await p.evaluate(() =>
    document.activeElement && document.activeElement.id === 'enhAddr'),
    '| value =', await p.inputValue('#enhAddr'));

  console.log('errors:', errs.length ? JSON.stringify(errs, null, 1) : 'none');
  await b.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
