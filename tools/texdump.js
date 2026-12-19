const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const FILE = path.resolve(__dirname, '..', 'prototype', 'index.html');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
(async () => {
  const b = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
  await p.goto('file:///' + FILE.replace(/\\/g, '/'));
  await p.waitForTimeout(1500);
  const url = await p.evaluate(() => window.__shadow.buildLandCanvas().toDataURL('image/png'));
  fs.writeFileSync(path.resolve(__dirname, '..', 'prototype', 'shots', 'z4-texture.png'),
    Buffer.from(url.split(',')[1], 'base64'));
  console.log('saved texture');
  await b.close();
})();
