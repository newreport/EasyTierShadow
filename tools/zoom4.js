// B1/B2 同主机：管理线抬高侧移 + 护套；潮汐波大小对比
const { chromium } = require('playwright-core');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
(async () => {
  const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  await p.goto('file:///' + path.join(ROOT, 'prototype', 'index.html').replace(/\\/g, '/'));
  await p.waitForTimeout(4500);
  const box = await p.$eval('#globeWrap', el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  const focus = async (lat, lon, dist) => {
    await p.evaluate(([la, lo, d]) => {
      const S = window.__shadow;
      const a = S.focusAngles(la, lo);
      S.state.rotX = a.a; S.state.rotY = a.b;
      S.state.dist = d; S.state.velX = 0; S.state.velY = 0;
    }, [lat, lon, dist]);
    await p.waitForTimeout(1200);
  };
  // 聚焦上海（B1/B2）
  await focus(31.23, 121.47, 1.45);
  await p.screenshot({ path: path.join(ROOT, 'prototype', 'shots', 'z9-coloc-close.png'),
    clip: { x: box.x + box.width * 0.22, y: box.y + box.height * 0.12, width: box.width * 0.56, height: box.height * 0.62 } });
  // 拉远一点看管理线与普通线并行
  await focus(34, 118, 2.0);
  await p.screenshot({ path: path.join(ROOT, 'prototype', 'shots', 'z10-coloc-wide.png'),
    clip: { x: box.x + box.width * 0.15, y: box.y + box.height * 0.08, width: box.width * 0.7, height: box.height * 0.7 } });
  // 只看管理节点 / 只看普通节点
  await p.click('[data-scope="mgmt"]');
  await p.waitForTimeout(900);
  await p.screenshot({ path: path.join(ROOT, 'prototype', 'shots', 'z11-scope-mgmt.png'),
    clip: { x: box.x + box.width * 0.15, y: box.y + box.height * 0.08, width: box.width * 0.7, height: box.height * 0.7 } });
  await p.click('[data-scope="normal"]');
  await p.waitForTimeout(900);
  await p.screenshot({ path: path.join(ROOT, 'prototype', 'shots', 'z12-scope-normal.png'),
    clip: { x: box.x + box.width * 0.15, y: box.y + box.height * 0.08, width: box.width * 0.7, height: box.height * 0.7 } });
  await p.click('[data-scope="both"]');
  await p.waitForTimeout(600);
  // 潮汐波三档
  await focus(31.23, 121.47, 1.6);
  for (const v of [0.3, 1, 2]) {
    await p.evaluate(x => { const el = document.getElementById('setTide'); el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    await p.waitForTimeout(600);
    await p.screenshot({ path: path.join(ROOT, 'prototype', 'shots', 'z13-tide-' + String(v).replace('.', '_') + '.png'),
      clip: { x: box.x + box.width * 0.25, y: box.y + box.height * 0.15, width: box.width * 0.5, height: box.height * 0.55 } });
  }
  console.log(JSON.stringify({ errs }));
  await b.close();
})();
