// 原型渲染验证：截图 + 控制台错误检查
// 用法：node tools/shot.js [输出目录]
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'prototype', 'index.html');
const OUTDIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'prototype', 'shots');

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
].find(p => fs.existsSync(p));

async function setGlobe(page, rotX, rotY, dist) {
  await page.evaluate(([a, b, d]) => {
    const S = window.__shadow;
    S.state.rotX = a; S.state.rotY = b; S.state.dist = d;
    S.state.velX = 0; S.state.velY = 0;
  }, [rotX, rotY, dist]);
  await page.waitForTimeout(700);
}

(async () => {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files']
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();

  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));

  await page.goto('file:///' + FILE.replace(/\\/g, '/'));
  await page.waitForTimeout(2500);

  await page.screenshot({ path: path.join(OUTDIR, '01-globe.png') });

  // 中国区域（验证国界、省界、百强城市）
  await setGlobe(page, 0.62, 2.88, 1.9);
  await page.screenshot({ path: path.join(OUTDIR, '02-china.png') });

  // 北美（验证州界与城市密度）
  await setGlobe(page, 0.75, 0.4, 1.9);
  await page.screenshot({ path: path.join(OUTDIR, '03-north-america.png') });

  // 南极洲
  await setGlobe(page, -1.2, 0.0, 2.4);
  await page.screenshot({ path: path.join(OUTDIR, '04-antarctica.png') });

  // 复位 + 心跳特写
  await setGlobe(page, 0.52, 2.88, 2.2);
  await page.screenshot({ path: path.join(OUTDIR, '05-heartbeat.png') });

  // 点击列表第一个节点 -> 聚焦
  const firstRow = await page.$('.node-row');
  if (firstRow) { await firstRow.click(); await page.waitForTimeout(1200); }
  await page.screenshot({ path: path.join(OUTDIR, '06-focus.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // 英文
  await page.selectOption('#langSel', 'en');
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUTDIR, '07-en.png') });

  // 日文 + 中国区域
  await page.selectOption('#langSel', 'ja');
  await setGlobe(page, 0.62, 2.88, 1.9);
  await page.screenshot({ path: path.join(OUTDIR, '08-ja-china.png') });

  // 波斯语（RTL）
  await page.selectOption('#langSel', 'fa');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUTDIR, '09-fa.png') });

  // 回到中文
  await page.selectOption('#langSel', 'zh');
  await page.waitForTimeout(500);

  // 自定义位置弹窗
  const tray = await page.$('.tray-item');
  if (tray) { await tray.click(); await page.waitForTimeout(500); }
  await page.screenshot({ path: path.join(OUTDIR, '10-modal.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // 历史视图
  await page.click('#nav button[data-view="history"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUTDIR, '11-history.png') });

  // 设置视图
  await page.click('#nav button[data-view="settings"]');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUTDIR, '12-settings.png') });
  await page.click('#nav button[data-view="globe"]');
  await page.waitForTimeout(500);

  // 平板
  await page.setViewportSize({ width: 1024, height: 1366 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUTDIR, '13-tablet.png'), fullPage: false });

  // 手机
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUTDIR, '14-phone.png'), fullPage: false });
  await page.screenshot({ path: path.join(OUTDIR, '15-phone-full.png'), fullPage: true });

  const info = await page.evaluate(() => ({
    canvasW: document.getElementById('overlay').width,
    canvasH: document.getElementById('overlay').height,
    nodes: document.querySelectorAll('.node-row').length,
    metrics: document.querySelectorAll('.metric').length,
    lang: document.documentElement.lang
  }));

  console.log(JSON.stringify({ errors, info }, null, 2));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
