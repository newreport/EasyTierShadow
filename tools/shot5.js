// 第五轮：律动与细节层特写（高倍放大，裁剪同一条边）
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
  fs.mkdirSync(OUTDIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files']
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));

  await page.goto('file:///' + FILE.replace(/\\/g, '/'));
  await page.waitForTimeout(2600);

  const box = await page.$eval('#globeWrap', el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

  // 聚焦北京—上海一带，放大到「区域」档
  await page.evaluate(() => {
    const S = window.__shadow;
    S.state.rotX = 0.60; S.state.rotY = 2.66; S.state.dist = 1.32;
    S.state.velX = 0; S.state.velY = 0;
  });
  await page.waitForTimeout(1200);

  const clip = { x: box.x + box.width / 2 - 230, y: box.y + box.height / 2 - 150, width: 460, height: 300 };

  for (const mode of ['comet', 'runner', 'train', 'ants', 'wave']) {
    await page.evaluate(m => { window.__shadow.state.rhythm = m; }, mode);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUTDIR, '60-close-' + mode + '.png'), clip });
  }

  // 关闭律动，只看线条两层
  await page.evaluate(() => { window.__shadow.state.rhythm = 'off'; });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUTDIR, '61-close-lines.png'), clip });

  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'NO ERRORS');
  await browser.close();
})();
