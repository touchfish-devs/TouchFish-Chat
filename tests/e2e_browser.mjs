import { chromium } from 'file:///D:/TFAI/frontend/node_modules/playwright-core/index.mjs';
const BASE = 'http://127.0.0.1:8000';
const shots = 'D:/TFAI/tests/shots/';
const browser = await chromium.launch({ executablePath: 'C:/Users/ywd/AppData/Local/ms-playwright/chromium_headless_shell-1200/chrome-headless-shell-win64/chrome-headless-shell.exe', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('401')) errors.push('[console] ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message.slice(0, 400)));
const log = (...a) => console.log('*', ...a);
const fail = [];
const check = (name, cond, extra = '') => { if (cond) { console.log('  PASS', name); } else { console.log('  FAIL', name, String(extra).slice(0, 300)); fail.push(name); } };

await page.goto(BASE + '/', { waitUntil: 'networkidle' });
check('default title is TF AI (no old brand)', (await page.title()) === 'TF AI', await page.title());
const htmlText = await (await fetch(BASE + '/')).text();
check('static html has TF AI title', htmlText.includes('<title>TF AI</title>') && !htmlText.includes('TFAI'));
const favSvg = await (await fetch(BASE + '/favicon.svg')).text();
check('favicon is info placeholder (not old face)', favSvg.includes('<rect') && favSvg.includes('cy="11.4"') && !favSvg.includes('M8 17.4a3.7'), favSvg.slice(0, 120));
const iconHref0 = await page.evaluate(() => document.querySelector('link[rel="icon"]')?.getAttribute('href') || '');
check('default favicon href is versioned', iconHref0.startsWith('/favicon.svg?v=3'), iconHref0);
// login page must be scrollable on short/narrow viewports (touch + wheel)
{
  const small = await ctx.newPage();
  await small.setViewportSize({ width: 900, height: 360 });
  await small.goto(BASE + '/', { waitUntil: 'networkidle' });
  await small.waitForTimeout(600);
  const r = await small.evaluate(() => {
    const box = document.querySelector('.xz-login-bg');
    return {
      overflowY: getComputedStyle(box).overflowY,
      scrollH: box.scrollHeight,
      clientH: box.clientHeight,
      touch: getComputedStyle(document.documentElement).touchAction,
      hasLogin: document.documentElement.hasAttribute('data-login'),
    };
  });
  check('login page scrollable on short viewport', r.overflowY === 'auto' && r.scrollH > r.clientH && r.touch === 'auto' && r.hasLogin, JSON.stringify(r));
  await small.mouse.move(450, 180);
  await small.mouse.wheel(0, 3000);
  await small.waitForTimeout(300);
  const st = await small.evaluate(() => {
    const box = document.querySelector('.xz-login-bg');
    const btns = [...document.querySelectorAll('button')].filter((b) => (b.textContent || '').trim() === '登录');
    const btn = btns[btns.length - 1];
    const rect = btn ? btn.getBoundingClientRect() : null;
    return { top: box.scrollTop, btnVisible: !!rect && rect.bottom <= innerHeight + 1 && rect.top >= -1 };
  });
  check('login page can scroll to submit button', st.top > 0 && st.btnVisible, JSON.stringify(st));
  await small.close();
}
await page.fill('#login-username', 'admin');
await page.fill('#login-password', 'admin123456');
await page.press('#login-password', 'Enter');
await page.waitForTimeout(1400);

// 1. manual auto-opens, dynamic default (4 tabs, no writing tab)
const manualDlg = page.locator('[role="dialog"][aria-label$="使用手册"]');
check('manual auto open', (await manualDlg.count()) > 0);
const manualText = await manualDlg.innerText();
check('manual default brand', manualText.includes('TF AI使用手册'));
check('manual has 4 tabs & no 读后续写', manualText.includes('介绍') && manualText.includes('模型') && manualText.includes('理科') && manualText.includes('通用') && !manualText.includes('读后续写'), manualText.slice(0, 120));
await page.screenshot({ path: shots + '60-manual-dynamic.png' });
await page.locator('[role="dialog"][aria-label$="使用手册"] button[aria-label="关闭"]').click();
await page.waitForTimeout(400);
const bodyText = await page.evaluate(() => document.body.innerText);
check('no 读后续写 anywhere', !bodyText.includes('读后续写'));
check('single new chat button', (await page.locator('button[aria-label="新建对话"]').count()) === 1 && (await page.locator('button[aria-label="新建读后续写对话"]').count()) === 0);
await page.screenshot({ path: shots + '61-home.png' });

// 1b. composer attachment entry + intent upload hint (mirrors the reference project)
const attachBtn = page.locator('button[aria-label="添加附件"]');
check('desktop attach button visible', (await attachBtn.count()) === 1 && (await attachBtn.isVisible()));
await page.locator('[data-starter="check"]').click();
await page.waitForTimeout(350);
const hintPill = page.locator('button[aria-label="拍照或选择附件"]');
check(
  'intent switches attach button to 拍照/选图 hint',
  (await hintPill.count()) === 1 && (await hintPill.isVisible()) && (await hintPill.innerText()).includes('拍照') && (await hintPill.innerText()).includes('选图'),
  await hintPill.innerText().catch(() => '')
);
check(
  'intent sets upload placeholder',
  ((await page.locator('textarea[aria-label="输入消息"]').getAttribute('placeholder')) || '').includes('上传作业照片'),
  await page.locator('textarea[aria-label="输入消息"]').getAttribute('placeholder')
);
const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null), hintPill.click()]);
check('attach button opens file chooser', !!fc);
if (fc) {
  await fc.setFiles('D:/TFAI/tests/test_upload.png');
  await page.waitForTimeout(1100);
  check('picked file appears in attachment tray', (await page.locator('ul[aria-label="待发送的附件"] li').count()) === 1);
  const rmBtn = page.locator('ul[aria-label="待发送的附件"] li button[aria-label^="移除"]').first();
  if (await rmBtn.count()) await rmBtn.click();
  await page.waitForTimeout(200);
}
await page.locator('[data-starter="check"]').click();
await page.waitForTimeout(350);
check('clearing intent restores attach icon button', (await page.locator('button[aria-label="添加附件"]').isVisible().catch(() => false)) === true);

// 2. chat flow: reply + viz
const ta = page.locator('textarea[aria-label="输入消息"]');
await ta.fill('帮我验证一下裂项求和公式');
await ta.press('Enter');
await page.waitForFunction(() => document.body.innerText.includes('精确计算验证'), null, { timeout: 60000 });
await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), null, { timeout: 60000 });
await page.waitForTimeout(600);
check('reply rendered', await page.evaluate(() => document.querySelectorAll('[data-quote-source]').length >= 1));
await ta.fill('给我演示一个可以拖动的二次函数');
await ta.press('Enter');
await page.waitForFunction(() => document.body.innerText.includes('可以直接拖动的交互演示'), null, { timeout: 60000 });
await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), null, { timeout: 60000 });
await page.waitForTimeout(1500);
const fr = page.frameLocator('.xz-viz iframe').first();
check('viz iframe works', (await fr.locator('#svg path').count()) >= 1 && (await fr.locator('#a').count()) === 1);
await page.evaluate(() => { const el = document.querySelector('[role="log"]'); if (el) el.scrollTop = el.scrollHeight; });
await page.waitForTimeout(300);
await page.screenshot({ path: shots + '62-chat.png' });

// 2e. viz iframe auto-height + dark theme full-page wipe + dark viz background
{
  const vizBody = page.frameLocator('.xz-viz iframe').first().locator('body');
  const fh = await page.evaluate(() => {
    const f = document.querySelector('.xz-viz iframe');
    return f ? f.getBoundingClientRect().height : 0;
  });
  const bodyH = await vizBody.evaluate((b) => Math.ceil(Math.max(b.scrollHeight, b.offsetHeight))).catch(() => -1);
  check('viz iframe auto-height follows content', fh > 0 && bodyH > 0 && Math.abs(fh - Math.min(4000, Math.max(120, bodyH))) <= 12, JSON.stringify({ fh, bodyH }));
  const lightBg = await vizBody.evaluate((b) => getComputedStyle(b).backgroundColor).catch(() => '');
  await page.evaluate(() => {
    window.__vt = [];
    const root = document.documentElement;
    const t0 = performance.now();
    const probe = () => {
      const clip = getComputedStyle(root, '::view-transition-new(root)').clipPath || '';
      const m = /circle\(([\d.]+)%/.exec(clip);
      const anim = document.getAnimations().some((a) => a.playState === 'running' && a.effect && a.effect.pseudoElement === '::view-transition-new(root)');
      window.__vt.push({ t: Math.round(performance.now() - t0), r: m ? parseFloat(m[1]) : null, anim });
      if (performance.now() - t0 < 2500) requestAnimationFrame(probe);
    };
    requestAnimationFrame(probe);
  });
  await page.locator('button[aria-label="换成暗色"]').click();
  await page.waitForTimeout(1300);
  const vt = await page.evaluate(() => window.__vt);
  const liveRadii = vt.filter((f) => f.anim && f.r != null).map((f) => f.r);
  const distinct = [...new Set(liveRadii.map((r) => Math.round(r)))];
  check('theme switch runs a circular view-transition wipe', liveRadii.length >= 4 && distinct.length >= 4 && Math.max(...liveRadii) - Math.min(...liveRadii) > 60, JSON.stringify({ frames: liveRadii.length, distinct: distinct.length, min: Math.min(...liveRadii), max: Math.max(...liveRadii) }));
  const darkState = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    runningPseudo: document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.pseudoElement).length,
    overlays: [...document.querySelectorAll('body > div')].filter((d) => { const cs = getComputedStyle(d); return cs.position === 'fixed' && cs.clipPath.includes('circle'); }).length,
  }));
  check('theme switches to dark without stuck wipe', darkState.theme === 'dark' && darkState.runningPseudo === 0 && darkState.overlays === 0, JSON.stringify(darkState));
  await page.waitForTimeout(900);
  const darkBg = await vizBody.evaluate((b) => getComputedStyle(b).backgroundColor).catch(() => '');
  check('viz iframe background follows dark theme', !!darkBg && darkBg !== lightBg && !/^rgb\(2[2-5]\d, 2[2-5]\d, 2[2-5]\d\)$/.test(darkBg), JSON.stringify({ lightBg, darkBg }));
  await page.screenshot({ path: shots + '62b-dark-viz.png' });
  await page.locator('button[aria-label="换成亮色"]').click();
  await page.waitForTimeout(1200);
  check('theme toggles back to light', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
}

// 2b. thinking seconds, inline figure in message flow, no replayed rise animation at stream end, toggles
const foldSummary2 = await page.locator('[data-quote-source] .thinking-fold summary').last().innerText();
check('thinking fold shows seconds', /秒/.test(foldSummary2), foldSummary2);
await page.evaluate(() => {
  window.__msgAnim = [];
  document.addEventListener('animationstart', (e) => {
    const t = e.target;
    if (t && t.matches && t.matches('[data-quote-source]')) window.__msgAnim.push(t.getAttribute('data-quote-source'));
  }, true);
});
await ta.fill('画一个函数图像');
await ta.press('Enter');
await page.waitForFunction(() => document.body.innerText.includes('图已经画好了'), null, { timeout: 60000 });
await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), null, { timeout: 60000 });
await page.waitForTimeout(700);
const lastMsg = page.locator('[data-quote-source]').last();
check('figure image shown inline in reply', (await lastMsg.locator('.md img[src*="figure.svg"]').count()) >= 1);
check('no duplicate bottom deliverable card for inline svg', (await lastMsg.locator('ul[aria-label="这条回复的文件"]').count()) === 0);
await ta.fill('你好呀');
await ta.press('Enter');
await page.waitForFunction(() => document.body.innerText.includes('关于「你好呀」'), null, { timeout: 60000 });
await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), null, { timeout: 60000 });
await page.waitForTimeout(600);
const animInfo = await page.evaluate(() => {
  const counts = {};
  for (const id of window.__msgAnim) counts[id] = (counts[id] || 0) + 1;
  const all = document.querySelectorAll('[data-quote-source]');
  return { counts, lastId: all[all.length - 1]?.getAttribute('data-quote-source') };
});
check('no replayed rise animation at stream end', animInfo.lastId && animInfo.counts[animInfo.lastId] === 1, JSON.stringify(animInfo).slice(0, 200));

// 2b2. answer feedback (赞/踩) persists across reload + risk report turn
{
  const lastAm = page.locator('[data-quote-source]').last();
  await lastAm.locator('button[aria-label="赞"]').click();
  await page.waitForTimeout(600);
  check('thumbs up pressed', (await lastAm.locator('button[aria-label="赞"]').getAttribute('aria-pressed')) === 'true');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const lastAm2 = page.locator('[data-quote-source]').last();
  check('feedback persists after reload', (await lastAm2.locator('button[aria-label="赞"]').getAttribute('aria-pressed')) === 'true');
  await lastAm2.locator('button[aria-label="踩"]').click();
  await page.waitForTimeout(600);
  check(
    'thumbs switches to down',
    (await lastAm2.locator('button[aria-label="踩"]').getAttribute('aria-pressed')) === 'true' &&
      (await lastAm2.locator('button[aria-label="赞"]').getAttribute('aria-pressed')) === 'false'
  );
  await ta.fill('请做一次风险上报测试');
  await ta.press('Enter');
  await page.waitForFunction(() => document.body.innerText.includes('这一步已经处理完成'), null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), null, { timeout: 60000 });
  await page.waitForTimeout(500);
}

const webBtn = page.locator('button[aria-label^="联网搜索"]');
check('web toggle default on', (await webBtn.count()) === 1 && (await webBtn.getAttribute('aria-pressed')) === 'true');
await webBtn.click();
await page.waitForTimeout(200);
check('web toggle off', (await page.locator('button[aria-label^="联网搜索"]').getAttribute('aria-pressed')) === 'false');
await page.locator('button[aria-label^="联网搜索"]').click();
await page.waitForTimeout(200);
await page.locator('button[aria-label^="思考与推理强度"]').click();
await page.waitForTimeout(250);
await page.locator('[role="menu"] button:has-text("不思考")').click();
await page.waitForTimeout(300);
check(
  'thinking off option works',
  ((await page.locator('button[aria-label^="思考与推理强度"]').getAttribute('aria-label')) || '').includes('不思考'),
  await page.locator('button[aria-label^="思考与推理强度"]').getAttribute('aria-label')
);
await page.locator('button[aria-label^="思考与推理强度"]').click();
await page.waitForTimeout(250);
await page.locator('[role="menu"] button:has-text("推理低")').click();
await page.waitForTimeout(300);

// 2c. conversation search dialog + Ctrl+K
await page.locator('button[aria-label="搜索对话"]').click();
await page.waitForTimeout(400);
let sDlg = page.locator('[role="dialog"][aria-label="搜索对话"]');
check('search dialog opens from top bar', (await sDlg.count()) === 1);
await sDlg.locator('input[aria-label="搜索关键词"]').fill('裂项');
await page.waitForTimeout(900);
const sText = await sDlg.innerText();
check('search dialog finds matching chat', sText.includes('帮我验证一下裂项求和公式'), sText.slice(0, 160));
await sDlg.locator('button:has-text("帮我验证一下裂项求和公式")').first().click();
await page.waitForTimeout(600);
check('search result click closes dialog', (await page.locator('[role="dialog"][aria-label="搜索对话"]').count()) === 0);
await page.keyboard.press('Control+k');
await page.waitForTimeout(400);
check('ctrl+k opens search dialog', (await page.locator('[role="dialog"][aria-label="搜索对话"]').count()) === 1);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// 2d. share link: generate, anonymous view, logged-in fork and continue
check('chat header has share button', (await page.locator('button[aria-label="分享对话"]').count()) === 1 && (await page.locator('button[aria-label="分享对话"]').isVisible()));
await page.locator('button[aria-label="分享对话"]').click();
await page.waitForTimeout(500);
check('share dialog opens from chat header', (await page.locator('[role="dialog"][aria-label="分享对话"]').count()) === 1);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await page.locator('button[aria-label="「帮我验证一下裂项求和公式」的操作"]').click();
await page.waitForTimeout(350);
await page.locator('[role="menu"] button:has-text("分享")').click();
await page.waitForTimeout(600);
const shareDlg = page.locator('[role="dialog"][aria-label="分享对话"]');
check('share dialog opens', (await shareDlg.count()) === 1);
await shareDlg.locator('button:has-text("生成分享链接")').click();
await page.waitForTimeout(900);
const shareLink = await shareDlg.locator('input[aria-label="分享链接"]').inputValue();
check('share link generated', /\/s\/s_/.test(shareLink), shareLink);
await shareDlg.locator('button[aria-label="关闭"]').click();
await page.waitForTimeout(300);

const anonCtx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
const anonPage = await anonCtx.newPage();
await anonPage.goto(shareLink, { waitUntil: 'networkidle' });
await anonPage.waitForTimeout(800);
const anonText = await anonPage.locator('body').innerText();
check('anonymous can view shared chat', anonText.includes('只读分享') && anonText.includes('精确计算验证') && anonText.includes('登录后导入并继续'), anonText.slice(0, 140));
await anonPage.waitForFunction(() => { const im = document.querySelector('img[src*="figure.svg"]'); return im && im.complete && im.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
const shareImg = await anonPage.evaluate(() => { const im = document.querySelector('img[src*="figure.svg"]'); return im ? { ok: im.complete && im.naturalWidth > 0, src: im.getAttribute('src') || '' } : null; });
check('shared image loads anonymously via share url', !!shareImg && shareImg.ok && shareImg.src.includes('share='), JSON.stringify(shareImg));
await anonPage.locator('button:has-text("登录后导入并继续")').click();
await anonPage.waitForTimeout(1000);
check('anonymous fork leads to login keeping next', anonPage.url().includes('next=') && (await anonPage.locator('#login-username').count()) === 1, anonPage.url());
await anonCtx.close();

const sharePage = await ctx.newPage();
await sharePage.goto(shareLink, { waitUntil: 'networkidle' });
await sharePage.waitForTimeout(800);
check('logged-in share page shows fork button', (await sharePage.locator('button:has-text("导入到我的对话并继续")').count()) === 1);
await sharePage.locator('button:has-text("导入到我的对话并继续")').click();
await sharePage.waitForFunction(() => location.pathname.startsWith('/c/'), null, { timeout: 15000 });
await sharePage.waitForTimeout(900);
check('fork navigates to new chat', /\/c\/c_/.test(sharePage.url()), sharePage.url());
const forkedBody = await sharePage.locator('body').innerText();
check('forked chat has shared content', forkedBody.includes('精确计算验证'), forkedBody.slice(0, 120));
const ta2 = sharePage.locator('textarea[aria-label="输入消息"]');
await ta2.fill('继续追问一下');
await ta2.press('Enter');
await sharePage.waitForFunction(() => document.body.innerText.includes('关于「继续追问一下」'), null, { timeout: 60000 });
await sharePage.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), null, { timeout: 60000 });
check('forked chat can continue conversation', true);
await sharePage.close();

// 3. manual button opens dynamic manual
await page.locator('button[aria-label="使用手册"]').first().click();
await page.waitForTimeout(500);
check('manual via button', (await page.locator('[role="dialog"][aria-label$="使用手册"]').count()) > 0);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// 4. admin: site & manual tab
await page.locator('button[aria-label="账号菜单"]').click();
await page.waitForTimeout(300);
await page.locator('[role="menu"] button:has-text("账号管理")').click();
await page.waitForTimeout(900);
await page.locator('button[role="tab"]:has-text("反馈与上报")').click();
await page.waitForTimeout(900);
const fbTabText = await page.locator('main').innerText();
check(
  'admin feedback tab shows thumbs feedback',
  fbTabText.includes('回答评价') && fbTabText.includes('踩') && fbTabText.includes('关于「你好呀」'),
  fbTabText.slice(0, 300)
);
check(
  'admin feedback tab shows risk report',
  fbTabText.includes('风险上报') && fbTabText.includes('有害内容') && fbTabText.includes('请做一次风险上报测试'),
  fbTabText.slice(0, 300)
);
await page.locator('button[role="tab"]:has-text("登录认证")').click();
await page.waitForTimeout(700);
const authTabText = await page.locator('main').innerText();
check(
  'admin auth tab shows TouchFish Auth settings',
  authTabText.includes('TouchFish Auth') && (await page.locator('#tf-base').count()) === 1 && authTabText.includes('/auth/touchfish/callback'),
  authTabText.slice(0, 160)
);
check('admin auth tab shows captcha settings', (await page.locator('#cap-provider').count()) === 1 && authTabText.includes('验证码'));
check('admin auth tab shows email SMTP settings', (await page.locator('#em-host').count()) === 1 && authTabText.includes('SMTP'));
await page.locator('button[role="tab"]:has-text("Skills")').click();
await page.waitForTimeout(800);
const skillsTabText = await page.locator('main').innerText();
check(
  'admin skills tab lists skills with switches',
  skillsTabText.includes('math-explanation') && (await page.locator('main [role="switch"]').count()) >= 5,
  skillsTabText.slice(0, 160)
);
await page.locator('main [role="switch"]').first().click();
await page.waitForTimeout(700);
const rowTextPrivate = await page.locator('main ul li').first().innerText();
check('skill marked private via switch', rowTextPrivate.includes('私密'), rowTextPrivate);
await page.locator('main [role="switch"]').first().click();
await page.waitForTimeout(700);
const rowTextPublic = await page.locator('main ul li').first().innerText();
check('skill restored to public', !rowTextPublic.includes('私密') && rowTextPublic.includes('公开'), rowTextPublic);

// model display order: create a second model, reorder with ↑/↓ buttons, then clean up
{
  const mk = await page.evaluate(async () =>
    (await (await fetch('/api/admin/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'sortb', label: '排序模型', providerId: 'p_demo', upstreamName: 'demo', enabled: true }),
    })).json())
  );
  check('second model created for ordering', !!mk && mk.id === 'sortb', JSON.stringify(mk).slice(0, 120));
  await page.locator('button[role="tab"]:has-text("模型与接口")').click();
  await page.waitForTimeout(900);
  check(
    'model reorder buttons visible',
    (await page.locator('button[aria-label="上移 排序模型"]').count()) === 1 &&
      (await page.locator('button[aria-label="下移 演示模型"]').count()) === 1
  );
  await page.locator('button[aria-label="上移 排序模型"]').click();
  await page.waitForTimeout(900);
  const order1 = await page.evaluate(async () => (await (await fetch('/api/admin/models')).json()).models.map((m) => m.id));
  check('model moved up via UI', order1[0] === 'sortb' && order1.includes('demo'), JSON.stringify(order1));
  await page.locator('button[aria-label="下移 排序模型"]').click();
  await page.waitForTimeout(900);
  const order2 = await page.evaluate(async () => (await (await fetch('/api/admin/models')).json()).models.map((m) => m.id));
  check('model moved down via UI', order2[0] === 'demo' && order2.includes('sortb'), JSON.stringify(order2));
  await page.evaluate(async () => {
    await fetch('/api/admin/models/sortb', { method: 'DELETE' });
  });
}
await page.locator('button[role="tab"]:has-text("站点与手册")').click();
await page.waitForTimeout(800);
check('default icon hint is info icon', (await page.locator('main').innerText()).includes('使用默认图标（信息图标）'));
await page.screenshot({ path: shots + '63-admin-site.png' });
await page.fill('#site-name', '测试小站');
await page.locator('input[type=file]').first().setInputFiles('D:/TFAI/tests/test_upload.png');
await page.waitForTimeout(900);
await page.locator('button:has-text("保存站点设置")').click();
await page.waitForTimeout(800);
check('brand name applied in sidebar', (await page.locator('nav[aria-label="侧栏"]').innerText()).includes('测试小站'));
check('document title updated', (await page.title()).includes('测试小站'));
const iconSrc = await page.locator('nav[aria-label="侧栏"] img').first().getAttribute('src').catch(() => '');
check('custom icon shown in sidebar', !!iconSrc && iconSrc.startsWith('/site/icon'), String(iconSrc));
const favHref = await page.evaluate(() => (document.querySelector('link[data-xz-favicon]') || document.querySelector('link[rel="icon"]'))?.getAttribute('href') || '');
check('favicon switches to custom site icon', favHref.startsWith('/site/icon'), favHref);
await page.waitForTimeout(300);
await page.screenshot({ path: shots + '64-admin-site-saved.png' });

// user agreement editor
await page.fill('#terms-text', '# 用户协议\n\n- 第一条：**好好学习**。');
await page.locator('button:has-text("保存用户协议")').click();
await page.waitForTimeout(900);
check('terms saved to public site', await page.evaluate(async () => (await (await fetch('/api/site')).json()).terms.includes('好好学习')));

// manual editing: change first para & save, verify in dialog
const manualSection = page.locator('section:has(#manual-tab-title)');
const tabTitleInput = page.locator('#manual-tab-title');
check('manual editor loaded', (await tabTitleInput.inputValue()) === '介绍');
const firstArea = manualSection.locator('textarea').first();
await firstArea.fill('## 欢迎使用测试手册');
await page.locator('button:has-text("预览当前页")').click();
await page.waitForTimeout(400);
check('manual preview shows edit', (await manualSection.innerText()).includes('欢迎使用测试手册'));
await page.locator('button:has-text("保存手册")').click();
await page.waitForTimeout(800);
await page.screenshot({ path: shots + '65-admin-manual-editor.png' });

// verify manual dialog content after save (navigate away from admin first via sidebar chat -> manual)
await page.locator('nav[aria-label="侧栏"] button[aria-label="新建对话"]').click();
await page.waitForTimeout(700);
await page.locator('button[aria-label="使用手册"]').first().click();
await page.waitForTimeout(500);
const m2 = await page.locator('[role="dialog"][aria-label$="使用手册"]').innerText();
check('manual edit visible in dialog', m2.includes('欢迎使用测试手册') && m2.includes('测试小站使用手册'), m2.slice(0, 120));
await page.screenshot({ path: shots + '66-manual-edited.png' });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// 5. admin: announcement -> banner
await page.locator('button[aria-label="账号菜单"]').click();
await page.waitForTimeout(300);
await page.locator('[role="menu"] button:has-text("账号管理")').click();
await page.waitForTimeout(800);
await page.locator('button[role="tab"]:has-text("公告")').click();
await page.waitForTimeout(700);
await page.fill('#nt-title', '测试公告');
await page.fill('#nt-body', '**注意**：明天上午系统维护。');
await page.locator('button:has-text("发布")').last().click();
await page.waitForTimeout(800);
await page.locator('nav[aria-label="侧栏"] button[aria-label="新建对话"]').click();
await page.waitForTimeout(700);
const bannerText = await page.locator('main').innerText();
check('notice banner visible', bannerText.includes('公告 · 测试公告') && bannerText.includes('明天上午系统维护'), bannerText.slice(0, 200));
check('notice banner markdown bold', (await page.locator('main strong:has-text("注意")').count()) >= 1);
await page.screenshot({ path: shots + '67-notice-banner.png' });
await page.locator('button:has-text("知道了")').click();
await page.waitForTimeout(700);
check('banner dismissed after 知道了', !(await page.locator('main').innerText()).includes('公告 · 测试公告'));

// 6. users: add account + promote to admin via UI
await page.locator('button[aria-label="账号菜单"]').click();
await page.waitForTimeout(300);
await page.locator('[role="menu"] button:has-text("账号管理")').click();
await page.waitForTimeout(800);
await page.locator('button[role="tab"]:has-text("用户与余额")').click();
await page.waitForTimeout(600);
const usersText = await page.locator('main').innerText();
check('no free/paid plan labels in users tab', !usersText.includes('免费') && !usersText.includes('付费') && usersText.includes('调余额'), usersText.slice(0, 150));
await page.locator('button:has-text("添加账号")').click();
await page.waitForTimeout(400);
await page.fill('#aa-username', 'helper');
await page.fill('#aa-name', '小助手');
await page.fill('#aa-pw', 'password123');
await page.locator('[role="dialog"] button:has-text("添加")').last().click();
await page.waitForTimeout(900);
const row = page.locator('tr', { hasText: 'helper' });
check('account created', (await row.count()) === 1);
await row.locator('button:has-text("设为管理员")').click();
await page.waitForTimeout(400);
await page.screenshot({ path: shots + '68-promote-confirm.png' });
await page.locator('[role="dialog"] button:has-text("设为管理员")').last().click();
await page.waitForTimeout(900);
check('promoted via UI', (await row.innerText()).includes('管理员') && (await row.locator('button:has-text("取消管理员")').count()) === 1, await row.innerText());
await page.screenshot({ path: shots + '69-admin-users.png' });

// 6b. custom invite code + redeem codes via admin UI
await page.locator('button[role="tab"]:has-text("邀请码")').click();
await page.waitForTimeout(600);
await page.fill('#iv-code', 'vip2026');
await page.locator('button:text-is("生成")').click();
await page.waitForTimeout(900);
const invCreated = page.locator('[role="dialog"][aria-label="邀请码已生成"]');
check('custom invite code via UI', (await invCreated.count()) === 1 && (await invCreated.innerText()).includes('VIP2026'), await invCreated.innerText().catch(() => ''));
await page.keyboard.press('Escape');
await page.waitForTimeout(400);

await page.locator('button[role="tab"]:has-text("兑换码")').click();
await page.waitForTimeout(700);
const rcText0 = await page.locator('main').innerText();
check('recharge card present with default off', rcText0.includes('充值页面') && rcText0.includes('充值页面已关闭（默认）') && (await page.locator('#rc-note').count()) === 1, rcText0.slice(0, 200));
await page.fill('#rd-code', 'welcome88');
await page.fill('#rd-amount', '8');
await page.locator('button:text-is("生成")').click();
await page.waitForTimeout(900);
const redeemCreated = page.locator('[role="dialog"][aria-label="兑换码已生成"]');
check('redeem code created via UI', (await redeemCreated.count()) === 1 && (await redeemCreated.innerText()).includes('WELCOME88'), await redeemCreated.innerText().catch(() => ''));
await redeemCreated.locator('button:has-text("关闭")').click();
await page.waitForTimeout(300);

// recharge closed by default: no entry in account menu or billing modal
await page.locator('nav[aria-label="侧栏"] button[aria-label="新建对话"]').click();
await page.waitForTimeout(700);
await page.locator('button[aria-label="账号菜单"]').click();
await page.waitForTimeout(300);
check('no recharge entry in account menu while closed', (await page.locator('[role="menu"] button:has-text("充值")').count()) === 0);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await page.locator('nav[aria-label="侧栏"] button:has-text("余额")').click();
await page.waitForTimeout(600);
const billDlg = page.locator('[role="dialog"][aria-label="余额与明细"]');
check(
  'billing modal hides redeem/recharge while closed',
  (await billDlg.locator('input[aria-label="兑换码"]').count()) === 0 && (await billDlg.locator('button:text-is("充值")').count()) === 0
);
await billDlg.locator('button:has-text("关闭")').click();
await page.waitForTimeout(300);

// admin enables recharge page with custom markdown note
await page.locator('button[aria-label="账号菜单"]').click();
await page.waitForTimeout(300);
await page.locator('[role="menu"] button:has-text("账号管理")').click();
await page.waitForTimeout(800);
await page.locator('button[role="tab"]:has-text("兑换码")').click();
await page.waitForTimeout(700);
await page.locator('main [role="switch"]').first().click();
await page.waitForTimeout(300);
await page.fill('#rc-note', '## 充值说明\n\n正在打折，**输入兑换码**即可充值。');
await page.locator('button:has-text("保存充值设置")').click();
await page.waitForTimeout(1000);
check('recharge page enabled via admin UI', (await page.locator('main').innerText()).includes('充值页面已开放'));

// user side: 充值 entry -> dialog renders markdown note + redeem input
await page.locator('nav[aria-label="侧栏"] button[aria-label="新建对话"]').click();
await page.waitForTimeout(700);
await page.locator('button[aria-label="账号菜单"]').click();
await page.waitForTimeout(300);
const rcItem = page.locator('[role="menu"] button:has-text("充值")');
check('account menu shows recharge entry when open', (await rcItem.count()) === 1);
await rcItem.click();
await page.waitForTimeout(500);
const rcDlg = page.locator('[role="dialog"][aria-label="充值"]');
const rcDlgText = await rcDlg.innerText().catch(() => '');
check(
  'recharge dialog shows markdown note',
  (await rcDlg.count()) === 1 && (await rcDlg.locator('h2:has-text("充值说明")').count()) === 1 && (await rcDlg.locator('strong:has-text("输入兑换码")').count()) === 1,
  rcDlgText.slice(0, 160)
);
await rcDlg.locator('input[aria-label="兑换码"]').fill('welcome88');
await rcDlg.locator('button:text-is("兑换")').click();
await page.waitForTimeout(1200);
await page.screenshot({ path: shots + '70-recharge.png' });
await rcDlg.locator('button[aria-label="关闭"]').click();
await page.waitForTimeout(300);
check('recharge dialog closes', (await page.locator('[role="dialog"][aria-label="充值"]').count()) === 0);
await page.locator('nav[aria-label="侧栏"] button:has-text("余额")').click();
await page.waitForTimeout(700);
const billDlg2 = page.locator('[role="dialog"][aria-label="余额与明细"]');
const billText = await billDlg2.innerText();
check('redeem success recorded in ledger', billText.includes('兑换码') && billText.includes('WELCOME88'), billText.slice(0, 220));
check('billing modal shows recharge button when open', (await billDlg2.locator('button:text-is("充值")').count()) === 1);
await billDlg2.locator('button:has-text("关闭")').click();
await page.waitForTimeout(300);

// 7. reload persistent brand / manual
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
check('brand persists after reload', (await page.locator('nav[aria-label="侧栏"]').innerText()).includes('测试小站'));
const iconSrc2 = await page.locator('nav[aria-label="侧栏"] img').first().getAttribute('src').catch(() => '');
check('icon persists after reload', !!iconSrc2 && iconSrc2.startsWith('/site/icon'));

// 8. email verification: register via UI -> verify code from dev outbox -> logged in
{
  const putRes = await page.evaluate(async () => {
    const r = await fetch('/api/admin/email', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ emailRequired: true, emailVerifyRequired: true, emailDevMode: true }) });
    return r.json();
  });
  check('email verification enabled via admin api', putRes.emailVerifyRequired === true && putRes.emailDevMode === true, JSON.stringify(putRes).slice(0, 160));
  const vctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const vp = await vctx.newPage();
  await vp.goto(BASE + '/', { waitUntil: 'networkidle' });
  await vp.locator('button[role="tab"]:has-text("注册")').click();
  await vp.waitForTimeout(500);
  const regText = await vp.locator('body').innerText();
  check('register form shows email required hint', (await vp.locator('#login-email').count()) === 1 && regText.includes('注册后需要完成邮箱验证才能登录'), regText.slice(0, 160));
  await vp.fill('#login-username', 'mailuser');
  await vp.fill('#login-email', 'mailuser@example.com');
  await vp.fill('#login-password', 'password123');
  await vp.fill('#login-pw2', 'password123');
  await vp.locator('button:has-text("注册并登录")').click();
  await vp.waitForTimeout(1300);
  check('register leads to email verify panel', (await vp.locator('#verify-code').count()) === 1, (await vp.locator('body').innerText()).slice(0, 160));
  const outbox = await page.evaluate(async () => (await (await fetch('/api/admin/email/outbox')).json()).emails || []);
  const mail = outbox.find((m) => m.to === 'mailuser@example.com');
  const code = mail ? (mail.code || (String(mail.body).match(/(\d{6})/) || [])[1] || '') : '';
  check('verification email stored in dev outbox', /^\d{6}$/.test(code), JSON.stringify(outbox.map((m) => m.to)));
  await vp.fill('#verify-code', code);
  await vp.locator('button:has-text("验证并登录")').click();
  await vp.waitForTimeout(1600);
  check('verify code logs the new user in', (await vp.locator('#verify-code').count()) === 0 && (await vp.locator('nav[aria-label="侧栏"]').count()) === 1, (await vp.locator('body').innerText()).slice(0, 160));
  // logging in again by password must work without verification now
  await vctx.close();
  const putBack = await page.evaluate(async () => {
    const r = await fetch('/api/admin/email', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ emailRequired: false, emailVerifyRequired: false, emailDevMode: false }) });
    return r.json();
  });
  check('email verification settings restored', putBack.emailVerifyRequired === false && putBack.emailDevMode === false);
}

// 9. user agreement: login/register link + account menu entry + markdown dialog
{
  const tctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const tp = await tctx.newPage();
  await tp.goto(BASE + '/', { waitUntil: 'networkidle' });
  await tp.waitForTimeout(700);
  check('login page shows terms link', (await tp.locator('button:has-text("《用户协议》")').count()) === 1);
  await tp.locator('button:has-text("《用户协议》")').click();
  await tp.waitForTimeout(400);
  const termsDlg = tp.locator('[role="dialog"][aria-label="用户协议"]');
  const termsText = await termsDlg.innerText().catch(() => '');
  check('terms dialog renders markdown', (await termsDlg.count()) === 1 && termsText.includes('第一条') && termsText.includes('好好学习'), termsText.slice(0, 160));
  await termsDlg.locator('button[aria-label="关闭"]').click();
  await tp.waitForTimeout(300);
  await tp.locator('button[role="tab"]:has-text("注册")').click();
  await tp.waitForTimeout(300);
  check('register page shows terms link', (await tp.locator('button:has-text("《用户协议》")').count()) === 1);
  await tctx.close();

  await page.locator('button[aria-label="账号菜单"]').click();
  await page.waitForTimeout(300);
  const termsItem = page.locator('[role="menu"] button:has-text("用户协议")');
  check('account menu shows terms item', (await termsItem.count()) === 1);
  await termsItem.click();
  await page.waitForTimeout(400);
  const termsDlg2 = page.locator('[role="dialog"][aria-label="用户协议"]');
  check('terms dialog opens from account menu', (await termsDlg2.count()) === 1 && (await termsDlg2.innerText()).includes('好好学习'));
  await termsDlg2.locator('button[aria-label="关闭"]').click();
  await page.waitForTimeout(300);
}

console.log('ERRORS:', JSON.stringify(errors.slice(0, 15)));
console.log('FAILED:', JSON.stringify(fail));
await browser.close();
process.exit(fail.length ? 1 : 0);
