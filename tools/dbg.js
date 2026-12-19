const { chromium } = require('playwright-core');
const path = require('path');
const FILE = 'H:/AICache/EasytierShadow/prototype/index.html';
(async () => {
  const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1600, height: 940 } });
  await p.goto('file:///' + FILE);
  await p.waitForTimeout(2000);
  const out = await p.evaluate(() => {
    const S = window.__shadow;
    const gl = document.getElementById('gl');
    const ov = document.getElementById('overlay');
    const wrap = document.getElementById('globeWrap');
    const r = (el) => { const b = el.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}; };
    const pts = {};
    S.state.nodes.slice(0,5).forEach(n => {
      if (n.geo.lat === null) return;
      const q = S.rotate(S.latLonToVec(n.geo.lat, n.geo.lon, S.R));
      const pr = S.project(q);
      pts[n.hostname] = { q: [q.x.toFixed(1), q.y.toFixed(1), q.z.toFixed(1)], screen: pr ? [Math.round(pr.x), Math.round(pr.y)] : null };
    });
    return { view: S.view, dist: S.state.dist, rotX: S.state.rotX, rotY: S.state.rotY,
             glRect: r(gl), ovRect: r(ov), wrapRect: r(wrap),
             glAttr: [gl.width, gl.height], ovAttr: [ov.width, ov.height], pts };
  });
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
