// 细节验证：南极洲 / 心跳 / 大气边缘的高倍截图
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'prototype', 'index.html');
const OUTDIR = path.join(ROOT, 'prototype', 'shots');

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
].find(p => fs.existsSync(p));

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files']
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('file:///' + FILE.replace(/\\/g, '/'));
  await page.waitForTimeout(2500);

  const box = await page.$eval('#globeWrap', el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

  // 南极洲
  await page.evaluate(() => { const S = window.__shadow; S.state.rotX = -1.25; S.state.rotY = 0.2; S.state.dist = 2.0; });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUTDIR, 'z1-antarctica.png'), clip: box });

  // 心跳特写（放大到中国—欧洲连线）
  await page.evaluate(() => { const S = window.__shadow; S.state.rotX = 0.62; S.state.rotY = 2.88; S.state.dist = 1.75; });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUTDIR, 'z2-heartbeat.png'), clip: box });

  // 大气边缘
  await page.evaluate(() => { const S = window.__shadow; S.state.rotX = 0.35; S.state.rotY = 2.6; S.state.dist = 3.4; });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUTDIR, 'z3-atmosphere.png'), clip: box });

  console.log(JSON.stringify({ errors }, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
