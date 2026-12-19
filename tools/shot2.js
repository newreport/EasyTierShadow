// 第二轮验证：多网络 / 心跳三模式 / 潮汐波 / 粒子配色 / 隐藏剔除 / 别名 / 标注层级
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

  // 1) 全球视图：标注层级（国家大、省极淡）
  await setGlobe(page, 0.52, 2.88, 3.4);
  await page.screenshot({ path: path.join(OUTDIR, '20-labels-global.png'), clip: box });

  // 2) 心跳三模式特写（同一视角）
  await setGlobe(page, 0.62, 2.88, 1.75, 900);
  for (const mode of ['A', 'B', 'C']) {
    await page.evaluate(m => { window.__shadow.state.heartMode = m; }, mode);
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUTDIR, '21-heart-' + mode + '.png'), clip: box });
  }
  await page.evaluate(() => { window.__shadow.state.heartMode = 'A'; });

  // 3) 潮汐波 + 重要性环（拉近到上海）
  await setGlobe(page, 0.55, 2.88, 1.6, 900);
  await page.screenshot({ path: path.join(OUTDIR, '22-tide.png'), clip: box });

  // 4) 粒子配色四选项
  const modes = ['solid-same', 'solid-diff', 'ring-same', 'ring-diff'];
  for (const m of modes) {
    await page.evaluate(x => { window.__shadow.state.particleMode = x; }, m);
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUTDIR, '23-particles-' + m + '.png'), clip: box });
  }
  await page.evaluate(() => { window.__shadow.state.particleMode = 'solid-diff'; });

  // 5) 切换到全增强网络
  await page.selectOption('#netSel', 'full-rpc-net');
  await page.waitForTimeout(900);
  await setGlobe(page, 0.52, 2.88, 2.4, 900);
  await page.screenshot({ path: path.join(OUTDIR, '24-net-full-rpc.png') });

  // 全增强网络下的历史面板
  await page.click('#nav button[data-view="history"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUTDIR, '25-history-full-rpc.png') });
  await page.click('#nav button[data-view="globe"]');
  await page.waitForTimeout(500);

  // 6) 别名 + 隐藏 + 剔除
  await page.selectOption('#netSel', 'demo-net');
  await page.waitForTimeout(700);
  const rows = await page.$$('.node-row[data-key]');
  if (rows.length > 1) { await rows[1].click(); await page.waitForTimeout(800); }
  await page.fill('#aliasInput', '北京网关');
  await page.dispatchEvent('#aliasInput', 'change');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUTDIR, '26-alias.png') });

  // 隐藏第 3 个节点、剔除第 4 个
  await page.evaluate(() => {
    const S = window.__shadow;
    const ns = S.state.nodes;
    ns[2].hidden = true;
    ns[3].excluded = true;
    S.computeImportance();
  });
  await page.evaluate(() => { window.__shadow.switchNetwork(window.__shadow.state.net); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUTDIR, '27-hidden-excluded.png') });

  // 7) 设置页（新选项）
  await page.click('#nav button[data-view="settings"]');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUTDIR, '28-settings.png'), fullPage: true });
  await page.click('#nav button[data-view="globe"]');
  await page.waitForTimeout(400);

  // 8) 清晰度 8192
  await page.evaluate(() => { window.__shadow.applyTexSize(8192); });
  await setGlobe(page, 0.62, 2.88, 1.7, 1200);
  await page.screenshot({ path: path.join(OUTDIR, '29-tex8192.png'), clip: box });
  await page.evaluate(() => { window.__shadow.applyTexSize(4096); });

  const info = await page.evaluate(() => ({
    net: window.__shadow.state.net,
    nodes: window.__shadow.state.nodes.length,
    imp: window.__shadow.state.nodes.map(n => Math.round((n.imp || 0) * 100)),
    hidden: window.__shadow.state.nodes.filter(n => n.hidden).length,
    excluded: window.__shadow.state.nodes.filter(n => n.excluded).length
  }));

  console.log(JSON.stringify({ errors, info }, null, 2));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
