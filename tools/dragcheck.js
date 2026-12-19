// 地球交互验证：画布尺寸、拖动方向（表面是否跟随鼠标）
// 用法：node tools/dragcheck.js
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'prototype', 'index.html');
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
  const page = await browser.newPage({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));

  await page.goto('file:///' + FILE.replace(/\\/g, '/'));
  await page.waitForTimeout(2500);

  // 尺寸一致性
  const size = await page.evaluate(() => {
    const S = window.__shadow;
    const wrap = document.getElementById('globeWrap').getBoundingClientRect();
    const ov = document.getElementById('overlay');
    return {
      viewW: S.view.w, viewH: S.view.h,
      wrapW: Math.round(wrap.width), wrapH: Math.round(wrap.height),
      canvasW: ov.width, canvasH: ov.height,
      aspect: +S.view.aspect.toFixed(3)
    };
  });

  const box = await page.$eval('#overlay', el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;

  // 取当前可见节点里最靠近屏幕中心的一个作为参照
  const pick = () => page.evaluate(() => {
    const S = window.__shadow;
    const list = S.state.screenNodes.map(n => ({ key: n.key, x: n.x, y: n.y }));
    if (!list.length) return null;
    list.sort((a, b) => Math.hypot(a.x - S.view.w / 2, a.y - S.view.h / 2) -
                        Math.hypot(b.x - S.view.w / 2, b.y - S.view.h / 2));
    return list[0];
  });

  async function drag(dx, dy) {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    const before = await pick();
    await page.mouse.move(cx + dx, cy + dy, { steps: 12 });
    await page.waitForTimeout(120);
    const after = await pick();
    await page.mouse.up();
    await page.waitForTimeout(80);
    return { before, after, movedX: after.x - before.x, movedY: after.y - before.y };
  }

  const right = await drag(120, 0);
  const down = await drag(0, 120);

  const ok = {
    sizeMatch: size.viewW === size.wrapW && size.viewH === size.wrapH && size.canvasH === size.wrapH,
    dragRightMovesRight: right.movedX > 0,
    dragDownMovesDown: down.movedY > 0
  };

  console.log(JSON.stringify({ size, right, down, ok, errors }, null, 2));
  await browser.close();
  if (!ok.sizeMatch || !ok.dragRightMovesRight || !ok.dragDownMovesDown || errors.length) process.exit(2);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
