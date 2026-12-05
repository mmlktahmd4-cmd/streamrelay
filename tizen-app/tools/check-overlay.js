// يفتح بوابة المشاهدة، يدخل بحساب مشاهد، يشغّل أول قناة، ويتحقق من ظهور الشعار فوق المشغّل.
const path = require('path');
const puppeteer = require(process.env.PUPPETEER_DIR || 'puppeteer-core');
const [, , BASE = 'http://10.33.10.1', USER, PASS] = process.argv;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--window-size=1400,900', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/watch/login', { waitUntil: 'networkidle2' });
  const inputs = await page.$$('input');
  await inputs[0].type(USER); await inputs[1].type(PASS);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => {}), page.keyboard.press('Enter')]);
  await sleep(2500);
  console.log('بعد الدخول:', page.url());
  // أول بطاقة قناة قابلة للنقر
  const clicked = await page.evaluate(() => {
    // بطاقة القناة: أصغر عنصر نصّه «بي ان سبورت 1» ثم أقرب أب قابل للنقر
    const leaf = [...document.querySelectorAll('body *')]
      .find((n) => n.children.length === 0 && (n.textContent || '').trim() === 'بي ان سبورت 1');
    if (!leaf) return null;
    const el = leaf.closest('a, button, [role="button"], [class*="cursor-pointer"]') || leaf.parentElement;
    el.click();
    return (leaf.textContent || '').trim();
  });
  console.log('فتحت القناة:', clicked);
  await sleep(12000);
  const r = await page.evaluate(() => {
    const img = [...document.querySelectorAll('img')].find((i) => (i.getAttribute('src') || '').includes('overlay-logo'));
    const v = document.querySelector('video');
    if (!img) return { overlay: 'غير موجود في الصفحة', video: !!v };
    const b = img.getBoundingClientRect(), vb = v ? v.getBoundingClientRect() : null;
    return {
      overlay: 'موجود', loaded: img.complete && img.naturalWidth > 0, natural: img.naturalWidth + 'x' + img.naturalHeight,
      box: Math.round(b.width) + 'x' + Math.round(b.height), opacity: getComputedStyle(img).opacity,
      video: vb ? Math.round(vb.width) + 'x' + Math.round(vb.height) : null, url: location.pathname,
    };
  });
  console.log('النتيجة:', JSON.stringify(r));
  console.log('أخطاء الصفحة:', errors.length ? errors.join(' | ') : 'لا شيء');
  await page.screenshot({ path: path.join(__dirname, 'overlay-shot.png') });
  await browser.close();
})().catch((e) => { console.error('فشل:', e.message); process.exit(1); });
