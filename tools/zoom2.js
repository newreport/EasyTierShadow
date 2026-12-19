// 心跳三模式的高倍对比：同一视角、同一局部，分别截 A / B / C
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'prototype', 'index.html');
const OUTDIR = path.join(ROOT, 'prototype', 'shots');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files']
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('file:///' + FILE.replace(/\\/g, '/'));
  await page.waitForTimeout(2500);

  const box = await page.$eval('#globeWrap', el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

  await page.evaluate(() => {
    const S = window.__shadow;
    S.state.rotX = 0.62; S.state.rotY = 2.88; S.state.dist = 1.75;
    S.state.velX = 0; S.state.velY = 0;
  });
  await page.waitForTimeout(900);

  // 只截上海—北京一带
  const clip = { x: box.x + box.width * 0.52, y: box.y + box.height * 0.24, width: box.width * 0.42, height: box.height * 0.38 };

  for (const mode of ['A', 'B', 'C']) {
    await page.evaluate(m => { window.__shadow.state.heartMode = m; }, mode);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUTDIR, 'z5-heart-' + mode + '.png'), clip });
  }

  // WS 波动折线特写（切到全增强网络里 ws 边较多的视角）
  await page.evaluate(() => { window.__shadow.state.heartMode = 'A'; window.__shadow.switchNetwork('full-rpc-net'); });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUTDIR, 'z6-full-rpc.png'), clip: box });

  console.log(JSON.stringify({ errors }, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
