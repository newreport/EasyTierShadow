// 第四轮验证：律动 6 种 / LOD 四档 / 细节层 / B1-B2 同心嵌套 / 无关淡出 / 块大小形状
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
  await page.waitForTimeout(2600);

  const box = await page.$eval('#globeWrap', el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

  // 1) LOD 四档（默认彗星拖尾）
  const tiers = [[3.0, '50-lod0-global'], [2.2, '51-lod1-continent'], [1.6, '52-lod2-country'], [1.15, '53-lod3-region']];
  for (const [dist, name] of tiers) {
    await setGlobe(page, 0.52, 2.88, dist, 900);
    await page.screenshot({ path: path.join(OUTDIR, name + '.png') });
  }

  // 2) 六种律动（同一视角，中等缩放）
  await setGlobe(page, 0.52, 2.88, 1.9, 700);
  for (const mode of ['comet', 'runner', 'train', 'ants', 'wave', 'off']) {
    await page.evaluate(m => { window.__shadow.state.rhythm = m; }, mode);
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUTDIR, '54-rhythm-' + mode + '.png') });
  }
  await page.evaluate(() => { window.__shadow.state.rhythm = 'comet'; });

  // 3) B1/B2 同心嵌套特写（上海）
  await setGlobe(page, 0.56, 2.62, 1.25, 900);
  await page.screenshot({ path: path.join(OUTDIR, '55-coloc-concentric.png') });
  await page.screenshot({
    path: path.join(OUTDIR, '56-coloc-zoom.png'),
    clip: { x: box.x + box.width / 2 - 260, y: box.y + box.height / 2 - 180, width: 520, height: 360 }
  });

  // 4) 范围开关下的无关节点淡出
  await setGlobe(page, 0.52, 2.88, 2.3, 800);
  await page.click('[data-scope="mgmt"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUTDIR, '57-scope-mgmt-dim.png') });
  await page.click('[data-scope="both"]');
  await page.waitForTimeout(500);

  // 5) 全连接 + 流动虚线
  await page.selectOption('#netSel', 'full-rpc-net');
  await page.waitForTimeout(1000);
  await setGlobe(page, 0.52, 2.88, 2.4, 900);
  await page.screenshot({ path: path.join(OUTDIR, '58-full-comet.png') });
  await page.evaluate(() => { window.__shadow.state.rhythm = 'ants'; });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUTDIR, '59-full-ants.png') });
  await page.evaluate(() => { window.__shadow.state.rhythm = 'comet'; });

  // 6) 数值自检
  const info = await page.evaluate(() => {
    const S = window.__shadow;
    const arcs = S.arcs().filter(Boolean);
    const durs = arcs.map(a => a.dur);
    const blocks = arcs.map(a => {
      const e = a.edge;
      return e.rateAB && e.pktsAB ? e.rateAB / e.pktsAB : null;
    }).filter(v => v !== null);
    const offlineNodes = S.state.nodes.filter(n => !n.online).map(n => n.key);
    const offlineEdges = S.state.edges.filter(e => offlineNodes.indexOf(e.a) >= 0 || offlineNodes.indexOf(e.b) >= 0).length;
    return {
      arcs: arcs.length,
      durMin: Math.min.apply(null, durs), durMax: Math.max.apply(null, durs),
      blockMin: Math.min.apply(null, blocks), blockMax: Math.max.apply(null, blocks),
      offlineNodes, offlineEdges,
      screenNodes: S.state.screenNodes.map(n => ({ key: n.key, r: +n.r.toFixed(1), inner: +n.inner.toFixed(1) }))
    };
  });

  console.log(JSON.stringify(info, null, 1));
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'NO ERRORS');
  await browser.close();
})();
