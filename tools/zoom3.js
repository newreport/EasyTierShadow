// 冻结心跳相位后对比 A / B / C（把 beat 设成极大值，脉冲停在各自的 phase 位置）
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'prototype', 'index.html');
const OUTDIR = path.join(ROOT, 'prototype', 'shots');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files']
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('file:///' + FILE.replace(/\\/g, '/'));
  await page.waitForTimeout(2500);
  const box = await page.$eval('#globeWrap', el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await page.evaluate(() => {
    const S = window.__shadow;
    S.state.rotX = 0.62; S.state.rotY = 2.88; S.state.dist = 1.75; S.state.velX = 0; S.state.velY = 0;
    S.state.beat = 100000; S.buildArcs();
  });
  await page.waitForTimeout(900);
  const clip = { x: box.x + box.width * 0.50, y: box.y + box.height * 0.22, width: box.width * 0.45, height: box.height * 0.42 };
  for (const mode of ['A', 'B', 'C']) {
    await page.evaluate(m => { window.__shadow.state.heartMode = m; }, mode);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUTDIR, 'z7-frozen-' + mode + '.png'), clip });
  }
  console.log(JSON.stringify({ errors }, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
