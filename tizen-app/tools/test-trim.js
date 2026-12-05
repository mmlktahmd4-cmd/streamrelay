// يختبر دالة prepareLogo الحقيقية (مستخرجة من OverlaySettings.jsx كما هي) على الشعار المرفوع في اللوحة.
const fs = require('fs');
const path = require('path');
const puppeteer = require(process.env.PUPPETEER_DIR || 'puppeteer-core');
const SRC = process.argv[2];
const LOGO_URL = process.argv[3];
const jsx = fs.readFileSync(SRC, 'utf8');
const a = jsx.indexOf('const MAX_LOGO_WIDTH');
const b = jsx.indexOf('function errorText');
const fnCode = jsx.slice(a, b);

(async () => {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new' });
  const page = await browser.newPage();
  await page.goto('http://10.33.10.1/api/health');
  const r = await page.evaluate(async (code, logoUrl) => {
    // eslint-disable-next-line no-eval
    const prepareLogo = eval('(() => {' + code + '; return prepareLogo; })()');
    let blob;
    if (logoUrl === 'synthetic') {
      // صورة اختبار: 1194×2560 شفافة، وفيها شعار 400×300 في المنتصف (مثل لقطة جوال)
      const c = document.createElement('canvas'); c.width = 1194; c.height = 2560;
      const x = c.getContext('2d'); x.fillStyle = '#14B8A6'; x.fillRect(397, 1130, 400, 300);
      blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    } else {
      blob = await (await fetch(logoUrl)).blob();
    }
    const file = new File([blob], 'logo.png', { type: blob.type });
    const dims = (f) => new Promise((res) => { const i = new Image(); i.onload = () => res(i.naturalWidth + 'x' + i.naturalHeight); i.src = URL.createObjectURL(f); });
    const out = await prepareLogo(file);
    const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(out.file); });
    return { before: (await dims(file)) + ' / ' + Math.round(file.size / 1024) + 'KB', after: (await dims(out.file)) + ' / ' + Math.round(out.file.size / 1024) + 'KB', type: out.file.type, trimmed: out.trimmed, dataUrl };
  }, fnCode, LOGO_URL);
  const { dataUrl, ...info } = r;
  console.log(JSON.stringify(info));
  fs.writeFileSync(path.join(__dirname, 'trimmed-logo.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));
  await browser.close();
})().catch((e) => { console.error('فشل:', e.message); process.exit(1); });
