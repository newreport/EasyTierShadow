// 第三轮验证：多网络全连接 / 连线范围开关 / 管理线护套 / 潮汐波大小 / B1-B2 同主机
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

async function setGlobe(page, rotX, rotY, dist, wait) {
  await page.evaluate(([a, b, d]) => {
    const S = window.__shadow;
    S.state.rotX = a; S.state.rotY = b; S.state.dist = d;
    S.state.velX = 0; S.state.velY = 0;
  }, [rotX, rotY, dist]);
  await page.waitForTimeout(wait || 700);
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

  const box = await page.$eval('#globeWrap', el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

  // 1) demo-net：三种范围
  await setGlobe(page, 0.52, 2.88, 2.6, 900);
  await page.screenshot({ path: path.join(OUTDIR, '40-demo-both.png') });
  await page.click('[data-scope="mgmt"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUTDIR, '41-demo-mgmt.png') });
  await page.click('[data-scope="normal"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUTDIR, '42-demo-normal.png') });
  await page.click('[data-scope="both"]');
  await page.waitForTimeout(500);

  // 2) full-rpc-net：全连接
  await page.selectOption('#netSel', 'full-rpc-net');
  await page.waitForTimeout(900);
  await setGlobe(page, 0.52, 2.88, 2.6, 900);
  await page.screenshot({ path: path.join(OUTDIR, '43-full-both.png') });
  await page.click('[data-scope="mgmt"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUTDIR, '44-full-mgmt.png') });
  await page.click('[data-scope="normal"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUTDIR, '45-full-normal.png') });
  await page.click('[data-scope="both"]');
  await page.waitForTimeout(500);

  // 3) B1 / B2 同主机：拉近看管理线与普通线是否错开
  await page.selectOption('#netSel', 'demo-net');
  await page.waitForTimeout(800);
  await setGlobe(page, 0.56, 2.98, 1.55, 1000);
  await page.screenshot({ path: path.join(OUTDIR, '46-coloc.png'), clip: box });

  // 4) 潮汐波大小
  for (const v of [0.3, 1, 2]) {
    await page.evaluate(x => {
      const el = document.getElementById('setTide');
      el.value = x; el.dispatchEvent(new Event('input', { bubbles: true }));
    }, v);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUTDIR, '47-tide-' + String(v).replace('.', '_') + '.png'), clip: box });
  }
  await page.evaluate(() => {
    const el = document.getElementById('setTide');
    el.value = 1; el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // 5) 管理节点详情
  const row = await page.$('.node-row[data-key="m1"]');
  if (row) { await row.click(); await page.waitForTimeout(800); }
  await page.screenshot({ path: path.join(OUTDIR, '48-mgmt-detail.png') });

  // 6) 设置页
  await page.click('#nav button[data-view="settings"]');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const el = document.getElementById('setTide');
    if (el) el.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUTDIR, '49-settings.png') });
  await page.click('#nav button[data-view="globe"]');
  await page.waitForTimeout(400);

  const info = await page.evaluate(() => {
    const S = window.__shadow;
    const net = S.state.net;
    const es = S.state.edges;
    const mgmt = es.filter(e => {
      const A = S.state.nodes.find(n => n.key === e.a), B = S.state.nodes.find(n => n.key === e.b);
      return (A && A.role === 'mgmt') || (B && B.role === 'mgmt');
    }).length;
    return {
      net, heart: S.state.heartMode, scope: S.state.scope,
      nodes: S.state.nodes.length, edges: es.length, mgmtEdges: mgmt, normalEdges: es.length - mgmt,
      dedupSample: es.filter(e => e.srcs.length > 1).slice(0, 3).map(e => e.a + '-' + e.b + ' ← ' + e.srcs.join('/')),
      allPairs: (S.state.nodes.length * (S.state.nodes.length - 1)) / 2
    };
  });

  console.log(JSON.stringify({ errors, info }, null, 2));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
