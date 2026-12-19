const { chromium } = require('playwright-core');
const path = require('path'); const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'prototype', 'index.html');
const OUT = path.join(ROOT, 'prototype', 'shots');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
(async () => {
  const b = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--allow-file-access-from-files'] });
  const p = await (await b.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 2 })).newPage();
  const errs=[]; p.on('pageerror', e=>errs.push(e.message)); p.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await p.goto('file:///' + FILE.replace(/\\/g,'/'));
  await p.waitForTimeout(2500);
  await p.evaluate(()=>{const S=window.__shadow;S.state.rotX=0.52;S.state.rotY=2.88;S.state.dist=3.0;S.state.velX=0;S.state.velY=0;});
  await p.waitForTimeout(1500);
  const info = await p.evaluate(()=>{
    const cv=document.getElementById('beatCv'); const r=cv.getBoundingClientRect();
    return {w:r.width,h:r.height,cw:cv.width,ch:cv.height, sub:document.getElementById('beatSub').textContent,
            fold:document.getElementById('beatFold').textContent, arcs:window.__shadow.arcs().filter(Boolean).length};
  });
  console.log(JSON.stringify(info));
  await p.screenshot({ path: path.join(OUT,'70-beat-strip.png') });
  const box = await p.$eval('#beatStrip', el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};});
  await p.screenshot({ path: path.join(OUT,'71-beat-strip-close.png'), clip: box });
  // 选中节点：只剩相关心跳线
  await p.evaluate(()=>{window.__shadow.state.selected='m1';});
  await p.waitForTimeout(800);
  console.log('selected sub =', await p.$eval('#beatSub', e=>e.textContent));
  await p.screenshot({ path: path.join(OUT,'72-beat-selected.png'), clip: box });
  // 折叠
  await p.evaluate(()=>{window.__shadow.state.selected=null; document.getElementById('beatFold').click();});
  await p.waitForTimeout(500);
  console.log('fold text =', await p.$eval('#beatFold', e=>e.textContent), 'canvas display =', await p.$eval('#beatCv', e=>e.style.display));
  // 关闭心跳带
  await p.evaluate(()=>{document.getElementById('beatFold').click(); const c=document.getElementById('setBeatStrip'); c.checked=false; c.dispatchEvent(new Event('change'));});
  await p.waitForTimeout(400);
  console.log('off display =', await p.$eval('#beatCv', e=>e.style.display));
  console.log(errs.length?('ERRORS:/n'+errs.join('\n')):'NO ERRORS');
  await b.close();
})();
