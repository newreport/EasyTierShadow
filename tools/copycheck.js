/**
 * 回归：实时刷新不能打断「选中 / 复制」。
 * 覆盖：地球页（节点列表 / 详情 / 图例 / 指标）、历史页、设置页、帮助页。
 *
 * 用法：SHADOW_PASS='<密码>' node copycheck.js
 */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const BASE = process.env.SHADOW_URL || 'http://127.0.0.1:8787';
const PASS = process.env.SHADOW_PASS || '';
const OUT = path.join(__dirname, '..', 'prototype', 'shots');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));

function log(...a) { console.log(...a); }

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  // 登录
  const needLogin = await page.evaluate(() => !!document.querySelector('#loginMask.open'));
  if (needLogin) {
    await page.fill('#loginUser', 'admin');
    await page.fill('#loginPass', PASS);
    await page.click('#loginBtn');
    await page.waitForTimeout(2500);
  }
  await page.waitForTimeout(2500);

  const results = [];

  /* 在给定元素里用鼠标真实拖选一段文字，然后等若干个实时帧，看选区还在不在 */
  async function selectAndHold(sel, label, holdMs) {
    const el = await page.$(sel);
    if (!el) { results.push({ label, ok: false, why: '元素不存在 ' + sel }); return; }
    const box = await el.boundingBox();
    if (!box || box.width < 4 || box.height < 4) {
      results.push({ label, ok: false, why: '元素不可见（宽高 ' +
        (box ? Math.round(box.width) + 'x' + Math.round(box.height) : 'null') + '）' }); return;
    }
    // 先用真实鼠标拖选（最接近用户操作）
    const y = box.y + Math.min(box.height / 2, 18);
    await page.mouse.move(box.x + box.width * 0.05, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.35, y, { steps: 6 });
    await page.mouse.move(box.x + box.width * 0.7, y, { steps: 6 });
    await page.mouse.up();

    let before = await page.evaluate(() => {
      const s = window.getSelection();
      return { text: s ? s.toString() : '', collapsed: s ? s.isCollapsed : true };
    });

    // 拖选没选到字（元素很窄 / 文字贴边）：退化为按 Range 选中该元素内的真实文本节点
    if (!before.text) {
      before = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { text: '', collapsed: true };
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          if (n.nodeValue && n.nodeValue.trim().length > 1) {
            const r = document.createRange();
            r.selectNodeContents(n);
            const s = window.getSelection();
            s.removeAllRanges();
            s.addRange(r);
            return { text: s.toString(), collapsed: s.isCollapsed };
          }
        }
        return { text: '', collapsed: true };
      }, sel);
    }

    await page.waitForTimeout(holdMs);

    const after = await page.evaluate(() => {
      const s = window.getSelection();
      return { text: s ? s.toString() : '', collapsed: s ? s.isCollapsed : true };
    });

    const ok = before.text.length > 0 && after.text === before.text && !after.collapsed;
    results.push({
      label,
      ok,
      why: ok ? '' : `选中前 ${before.text.length} 字（"${before.text.slice(0, 24)}"）→ ${holdMs}ms 后 ${after.text.length} 字（"${after.text.slice(0, 24)}"）`
    });

    // 复制
    if (ok) {
      await page.keyboard.press('Control+C');
    }
    await page.evaluate(() => window.getSelection().removeAllRanges());
  }

  /* ---------- 地球页 ---------- */
  await page.click('#nav button[data-view="globe"]');
  await page.waitForTimeout(1200);
  await selectAndHold('#nodeList .node-row .node-name', '地球·节点列表', 3000);
  await selectAndHold('#metrics .metric .metric-label', '地球·指标卡', 3000);
  await selectAndHold('#legend .legend-label', '地球·图例', 3000);
  await selectAndHold('#detail .section-title', '地球·详情面板', 3000);
  await selectAndHold('#globeHint', '地球·操作提示', 1500);
  await selectAndHold('.statusbar #stSource', '状态栏', 1500);

  /* ---------- 历史页 ---------- */
  await page.click('#nav button[data-view="history"]');
  await page.waitForTimeout(2500);
  await selectAndHold('#view-history .card-title', '历史·标题', 2500);
  await selectAndHold('#uptimeTable tbody tr td', '历史·在线率表', 2500);
  await selectAndHold('#eventTable tbody tr td', '历史·事件表', 2500);

  /* ---------- 设置页 ---------- */
  await page.click('#nav button[data-view="settings"]');
  await page.waitForTimeout(1500);
  await selectAndHold('#secPorts .form-label', '设置·服务端口', 2500);
  await selectAndHold('#secEnh .help-p', '设置·增强模式说明', 2500);
  await selectAndHold('#secEnh .help-code', '设置·客户机命令代码块', 2500);
  await selectAndHold('#secEnh .help-warn', '设置·安全提醒', 2500);

  /* 设置页布局：导航存在、卡片齐全、点导航能滚到位 */
  const setLayout = await page.evaluate(() => {
    const nav = document.querySelectorAll('#setNav [data-sec]');
    const cards = ['secPorts', 'secEnh', 'secRetain', 'secCollect', 'secAccount']
      .map(id => !!document.getElementById(id));
    return { navCount: nav.length, cardsOk: cards.every(Boolean), cards };
  });
  results.push({
    label: '设置页·分组导航与 5 张卡片',
    ok: setLayout.navCount === 5 && setLayout.cardsOk,
    why: setLayout.navCount === 5 && setLayout.cardsOk ? '' : JSON.stringify(setLayout)
  });

  // 点导航 → 滚到增强模式卡片
  await page.click('#setNav [data-sec="secEnh"]');
  await page.waitForTimeout(900);
  const scrolled = await page.evaluate(() => {
    const sc = document.querySelector('#view-settings .view-scroll');
    const el = document.getElementById('secEnh');
    if (!sc || !el) return null;
    const d = el.getBoundingClientRect().top - sc.getBoundingClientRect().top;
    return { d: Math.round(d), scrollTop: Math.round(sc.scrollTop), active: document.querySelector('#setNav .active')?.getAttribute('data-sec') };
  });
  results.push({
    label: '设置页·点导航滚到增强模式',
    ok: !!scrolled && Math.abs(scrolled.d) < 120 && scrolled.active === 'secEnh',
    why: scrolled ? JSON.stringify(scrolled) : '未找到滚动容器'
  });

  // 增强模式里的登记功能仍在设置页可用
  const regInSettings = await page.evaluate(() => ({
    addr: !!document.getElementById('enhAddr'),
    add: !!document.getElementById('enhAdd'),
    list: !!document.getElementById('enhList'),
    tabs: document.querySelectorAll('#enhTabs [data-os]').length
  }));
  results.push({
    label: '设置页·登记增强节点控件齐全',
    ok: regInSettings.addr && regInSettings.add && regInSettings.list && regInSettings.tabs === 3,
    why: JSON.stringify(regInSettings)
  });

  // 登记输入框在实时帧下不被冲掉
  await page.fill('#enhAddr', '203.0.113.10:15888');
  await page.focus('#enhAddr');
  await page.waitForTimeout(3000);
  const stillFocused = await page.evaluate(() => ({
    active: document.activeElement && document.activeElement.id,
    val: document.getElementById('enhAddr').value
  }));
  results.push({
    label: '设置页·登记输入框焦点保持',
    ok: stillFocused.active === 'enhAddr' && stillFocused.val === '203.0.113.10:15888',
    why: JSON.stringify(stillFocused)
  });
  await page.fill('#enhAddr', '');

  /* ---------- 帮助页 ---------- */
  await page.click('#nav button[data-view="help"]');
  await page.waitForTimeout(1200);
  await selectAndHold('#view-help .help-p', '帮助·正文段落', 3000);
  await selectAndHold('#view-help .help-q', '帮助·FAQ 问题', 3000);
  await selectAndHold('#view-help .help-list li', '帮助·列表项', 3000);

  // 帮助页不再有 RPC 配置卡片，只留指引 + 跳转按钮
  const helpRpc = await page.evaluate(() => ({
    hasRegCard: !!document.getElementById('enhList') &&
      !!document.getElementById('view-help').contains(document.getElementById('enhList')),
    hasGoBtn: !!document.getElementById('helpGoSettings'),
    cardCount: document.querySelectorAll('#view-help .card').length
  }));
  results.push({
    label: '帮助页·RPC 已移出，仅留指引与跳转',
    ok: !helpRpc.hasRegCard && helpRpc.hasGoBtn,
    why: JSON.stringify(helpRpc)
  });

  // 点跳转按钮 → 落到设置页增强模式
  await page.click('#helpGoSettings');
  await page.waitForTimeout(900);
  const jumped = await page.evaluate(() => ({
    view: document.querySelector('.view.active')?.id,
    active: document.querySelector('#setNav .active')?.getAttribute('data-sec')
  }));
  results.push({
    label: '帮助页·跳转按钮落到设置·增强模式',
    ok: jumped.view === 'view-settings' && jumped.active === 'secEnh',
    why: JSON.stringify(jumped)
  });

  await page.screenshot({ path: path.join(OUT, '97-settings-enh.png'), fullPage: false });

  /* ---------- 汇总 ---------- */
  let fail = 0;
  for (const r of results) {
    if (!r.ok) fail++;
    log((r.ok ? '  OK   ' : '  FAIL ') + r.label + (r.why ? '  ← ' + r.why : ''));
  }
  log('\n控制台错误：' + (errors.length ? errors.length : '无'));
  errors.slice(0, 8).forEach(e => log('   ! ' + e));
  log(`\n结果：${results.length - fail}/${results.length} 通过`);

  await browser.close();
  process.exit(fail || errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
