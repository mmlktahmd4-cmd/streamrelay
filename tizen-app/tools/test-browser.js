// اختبار التطبيق في Chrome بلا واجهة قبل الشاشة: دخول حقيقي للوحة، قائمة، رابط تشغيل، أزرار الريموت.
// الاستخدام: node tools/test-browser.js http://127.0.0.1:8771/index.html
// (Chrome المكتبي لا يشغّل HLS أصلياً، لذا نتحقق أن رابط التشغيل وصل لعنصر الفيديو لا من الصورة نفسها)
const path = require('path');
const puppeteer = require(process.env.PUPPETEER_DIR || 'puppeteer-core');

const URL = process.argv[2] || 'http://127.0.0.1:8771/index.html';
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--window-size=1920,1080', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });
  const errors = [], api = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('response', (r) => { if (r.url().includes('/api/')) api.push(r.request().method() + ' ' + r.url().replace(/^.*\/api/, '/api').replace(/\?.*$/, '') + ' → ' + r.status()); });

  await page.goto(URL, { waitUntil: 'load' });
  await sleep(9000);
  const snap = () => page.evaluate(() => ({
    status: document.getElementById('status').className === 'hidden' ? '' : document.getElementById('stext').textContent,
    banner: document.getElementById('bname').textContent + ' | ' + document.getElementById('bstate').textContent,
    count: document.getElementById('count').textContent,
    src: (document.getElementById('v').getAttribute('src') || '').replace(/\?.*$/, ''),
    listOpen: document.getElementById('list').className.indexOf('hidden') < 0,
    cats: Array.from(document.querySelectorAll('#cattrack .cat .name')).map((n) => n.textContent),
    channelsShown: document.querySelectorAll('#track .item').length,
    focusName: (document.querySelector('#track .item.focus .name') || {}).textContent || '',
    pane: document.getElementById('catcol').className.indexOf('active') >= 0 ? 'cat' : 'ch',
  }));
  console.log('بعد الإقلاع:', JSON.stringify(await snap(), null, 1));

  // ريموت: OK يفتح القائمة، يمين للأقسام، تحت قسم، يسار للقنوات، تحت قناة، OK تشغيل
  const key = async (code) => { await page.evaluate((c) => { const e = new KeyboardEvent('keydown', { bubbles: true }); Object.defineProperty(e, 'keyCode', { get: () => c }); document.dispatchEvent(e); }, code); await sleep(400); };
  await key(13);
  console.log('بعد OK:', JSON.stringify(await snap()));
  await key(39); await key(40);
  console.log('بعد يمين+تحت:', JSON.stringify(await snap()));
  await key(37); await key(40);
  const before = await snap();
  await key(13); await sleep(6000);
  console.log('بعد اختيار قناة وتشغيلها:', JSON.stringify(await snap()), '| المختارة كانت:', before.focusName);
  // رقم القناة
  await key(50); await sleep(1800); await sleep(5000);
  console.log('بعد رقم 2:', JSON.stringify(await snap()));

  console.log('\nطلبات اللوحة:\n  ' + [...new Set(api)].join('\n  '));
  console.log('\nأخطاء الصفحة:', errors.length ? '\n  ' + errors.join('\n  ') : 'لا شيء');
  await page.screenshot({ path: path.join(__dirname, 'shot.png') });
  await browser.close();
})().catch((e) => { console.error('فشل الاختبار:', e); process.exit(1); });
