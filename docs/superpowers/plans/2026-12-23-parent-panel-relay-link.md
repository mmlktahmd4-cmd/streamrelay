# رابط اللوحة الفرعية: خطة التنفيذ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** في اللوحة الرئيسية رابط M3U بمفتاح يحتوي كل القنوات بروابط دائمة، تستوردها اللوحة المحلية وتعيد بثها «عند الطلب».

**Architecture:**
- **الرئيسية، الخلفية:** خدمة جديدة `relay-feed.service.js` تبني القائمة وتدير المفتاح المخزَّن في جدول `settings`. المفتاح محفوظ في `settings` تحت `relay_feed`.
- **الرئيسية، المسارات:**
  - مسار عام بالمفتاح خارج `authenticate`.
  - مساران للمدير داخل `channel.routes.js`.
- **المحلية:** دالة انتظار في `utils/source-probe.js` تُستدعى قبل تشغيل FFmpeg لمصادر HLS، حتى لا يفشل أول فتح أمام رد 503 «جارٍ التشغيل».
- **الواجهة:** نافذة في صفحة القنوات للمدير.

**Tech Stack:** Node 20 + Fastify + PostgreSQL، واختبارات `node --test`، وReact + Vite + Tailwind.

**Spec:** `docs/superpowers/specs/2026-12-23-parent-panel-relay-link-design.md`

## Global Constraints

- **لا يتغيّر سلوك ما هو موجود:**
  - `GET /api/channels/playlist.m3u`.
  - الاستيراد من رابط.
  - روابط HLS الحالية.
  - تشغيل المصادر غير HLS.
- **المفتاح الغائب أو الخاطئ:** يردّ 404، ومثله إن لم يُنشأ مفتاح بعد. لا يردّ 401 ولا 500.
- **لا ظهور للمصدر:** `source_url` أو أي رابط للمزوّد لا يظهر في القائمة أبداً.
- **روابط دائمة بلا توقيع:** روابط القنوات في القائمة بالشكل `<hlsBase>/<channelId>/index.m3u8`، بلا `expires` ولا `sig`.
- **صيغة المفتاح:** 32 بايت عشوائية بصيغة hex، تُخزَّن في `settings` بالمفتاح `relay_feed` والقيمة `{ "token": "<hex>" }`.
- **مهلة الانتظار:** حتى 20 ثانية، وتُعاد المحاولة كل ثانية ما دام الرد 503.
- **نصوص الواجهة:** بالعربية، بلا رموز تعبيرية، وتتبع تصميم صفحة القنوات الحالي.
- **نهايات الأسطر:** LF في كل الملفات (CR=0)، ويُكتب بـ `io.open(..., newline='')` عند التعديل من بايثون.

## Review Focus

1. **مفتاح بطول مختلف عن المخزَّن:** `timingSafeEqual` يرمي استثناء، فيجب أن يردّ المسار 404 لا 500. الاختبار في المهمة 1.
2. **لم يُنشأ مفتاح بعد:** `?key=` الفارغ يجب ألا يطابق مفتاحاً فارغاً أو غائباً. الاختبار في المهمة 1.
3. **اسم قناة أو تصنيف فيه علامة `"` أو فاصلة:** يجب ألا يُفسد سطر EXTINF عند الاستيراد. الاختبار بـ `parseM3UContent` في المهمة 1.
4. **`hlsBase` ينتهي بـ `/`:** يجب ألا تظهر `//` في الرابط. الاختبار في المهمة 1.
5. **مصدر HLS لا يردّ إطلاقاً، أي يعلق الاتصال:** يجب أن ينتهي الانتظار ضمن المهلة لا أن يعلق التشغيل. لذلك مهلة كل طلب 3 ثوانٍ. الاختبار في المهمة 2.

---

### Task 1: قائمة الرئيسية بالمفتاح (خلفية)

**Files:**
- Create: `backend/src/services/relay-feed.service.js`
- Create: `backend/src/routes/relay-feed.routes.js`
- Modify: `backend/src/index.js`، لتسجيل المسار العام قبل `fastifyStatic`، مع `config: { rateLimit: false }`.
- Modify: `backend/src/routes/channel.routes.js`، لمساري المدير قبل `/:id`.
- Test: `backend/test/relay-feed.test.js`

**Interfaces:**
- Produces:
  - `buildRelayFeedM3U(channels: Array<{id,name,logo_url?,category_name?}>, { hlsBase: string, baseUrl: string }) => string` (دالة نقية).
  - `relayTokenMatches(given: string|undefined, stored: string|null|undefined) => boolean` (دالة نقية).
  - `getRelayFeedUrl() => Promise<string>`: تنشئ المفتاح إن غاب.
  - `rotateRelayFeedToken() => Promise<string>`: تعيد الرابط الجديد.
  - `GET /api/relay-feed.m3u?key=`: يردّ `audio/x-mpegurl`.
  - `GET /api/channels/meta/relay-feed`: يعيد `{ url }`.
  - `POST /api/channels/meta/relay-feed/rotate`: يعيد `{ url }`.
  - المساران الأخيران للمدير فقط: `requireMinRole('admin')`.

- [ ] **Step 1: اكتب الاختبارات الفاشلة**

```js
import { buildRelayFeedM3U, relayTokenMatches } from '../src/services/relay-feed.service.js';
import { parseM3UContent } from '../src/services/channel.service.js';

test('every channel gets a permanent link with no signature', () => {
  const m3u = buildRelayFeedM3U(
    [{ id: 'aaaaaaaa-0000-0000-0000-000000000001', name: 'beIN 1', category_name: 'رياضة' }],
    { hlsBase: 'https://tv.routrx.com/api/hls/', baseUrl: 'https://tv.routrx.com' });
  const [e] = parseM3UContent(m3u);
  assert.equal(e.url, 'https://tv.routrx.com/api/hls/aaaaaaaa-0000-0000-0000-000000000001/index.m3u8');
  assert.equal(e.name, 'beIN 1'); assert.equal(e.group, 'رياضة');
  assert.ok(!m3u.includes('expires=') && !m3u.includes('sig='));
  assert.ok(m3u.startsWith('#EXTM3U'));
});
test('quotes and commas in names do not break the line', () => {
  const m3u = buildRelayFeedM3U([{ id: 'x1', name: 'قناة "أ", ب', category_name: 'ع"ام' }],
    { hlsBase: 'https://h/api/hls', baseUrl: 'https://h' });
  const [e] = parseM3UContent(m3u);
  assert.equal(e.name, 'قناة "أ", ب');
  assert.equal(e.url, 'https://h/api/hls/x1/index.m3u8');
});
test('relative logo becomes absolute and absolute logo stays as is', () => {
  const m3u = buildRelayFeedM3U([{ id: 'a', name: 'A', logo_url: '/api/images/a.png' }, { id: 'b', name: 'B', logo_url: 'https://cdn/x.png' }],
    { hlsBase: 'https://h/api/hls', baseUrl: 'https://h/' });
  const [a, b] = parseM3UContent(m3u);
  assert.equal(a.logo_url, 'https://h/api/images/a.png'); assert.equal(b.logo_url, 'https://cdn/x.png');
});
test('key matching: correct, wrong, different length, missing, empty', () => {
  const t = 'ab'.repeat(32);
  assert.equal(relayTokenMatches(t, t), true);
  assert.equal(relayTokenMatches('cd'.repeat(32), t), false);
  assert.equal(relayTokenMatches('ab', t), false);
  assert.equal(relayTokenMatches(undefined, t), false);
  assert.equal(relayTokenMatches('', ''), false);
  assert.equal(relayTokenMatches('', null), false);
});
```

قاعدة الاسم: `"` داخل قيم السمات تُستبدل بـ `'`. الاسم بعد الفاصلة الأخيرة يبقى كما هو، لأن `parseM3UContent` يأخذ ما بعد أول `,` تالية للسمات. تحقّق أن الاختبار الثاني يمرّ بهذه القاعدة، وإن لم يمرّ فاجعل السمات بلا فواصل داخلها.

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

```
cd backend && node --test test/relay-feed.test.js
```

المتوقع: يفشل بخطأ `Cannot find module ... relay-feed.service.js`.

- [ ] **Step 3: نفّذ الخدمة والمسارات**

- **القنوات التي تدخل القائمة:** `SELECT c.id, c.name, c.logo_url, cat.name AS category_name FROM channels c LEFT JOIN categories cat ON cat.id = c.category_id WHERE c.is_active = true ORDER BY c.sort_order, c.name`. هذا قراري: القنوات المعطّلة لا تدخل القائمة.
- **أساس الروابط:** `hlsBase` من `getPublicUrls().hlsBase`، و`baseUrl` من `getPublicUrls().baseUrl`.
- **المفتاح:** `crypto.randomBytes(32).toString('hex')`. الحفظ بـ `INSERT ... ON CONFLICT (key) DO UPDATE` في `settings`.
- **مسار القائمة:**
  - يقرأ المفتاح المخزَّن.
  - إن لم يطابق `relayTokenMatches`، يردّ `reply.status(404).send({ error: 'Not found' })`.
  - إن طابق، يضع `Content-Type: audio/x-mpegurl; charset=utf-8` و`Cache-Control: no-store`.
- **شكل الرابط الذي يعيده `getRelayFeedUrl`:** `${baseUrl}/api/relay-feed.m3u?key=${token}`.

- [ ] **Step 4: شغّل كل الاختبارات وتأكد أنها تنجح**

```
cd backend && npm test
```

المتوقع: كل الاختبارات تنجح، أي 7 اختبارات قديمة و4 جديدة.

- [ ] **Step 5: Commit**

`feat(relay-feed): قائمة M3U بمفتاح للوحات الفرعية بروابط دائمة`

---

### Task 2: انتظار 503 قبل تشغيل FFmpeg (المحلية)

**Files:**
- Modify: `backend/src/utils/source-probe.js`
- Modify: `backend/src/services/stream.service.js`، قبل `sourceIsFiniteVod(sourceForProbe)` (نحو السطر 760).
- Test: `backend/test/source-probe.test.js`

**Interfaces:**
- Produces: `waitWhileSourceStarting(url: string, { timeoutMs = 20000, intervalMs = 1000, requestTimeoutMs = 3000 } = {}) => Promise<{ status: number|null, waitedMs: number }>`.
  - يعيد الطلب ما دام الرد 503.
  - يتوقف عند أول رد غير 503، أو عند انتهاء المهلة.
  - لا يرمي استثناء أبداً.

- [ ] **Step 1: اكتب الاختبارات الفاشلة**

الاختبارات على خادم HTTP محلي، بنفس أسلوب الاختبارات الموجودة:

```js
test('waits through 503 until 200', async () => {
  // يردّ الخادم 503 ثلاث مرات ثم 200 مع '#EXTM3U'
  const r = await waitWhileSourceStarting(url, { intervalMs: 50, timeoutMs: 5000 });
  assert.equal(r.status, 200); assert.equal(hits, 4);
});
test('404 does not wait', async () => {
  const r = await waitWhileSourceStarting(url404, { intervalMs: 50 });
  assert.equal(r.status, 404); assert.equal(hits404, 1);
});
test('a stuck 503 ends at the timeout', async () => {
  const t0 = Date.now();
  const r = await waitWhileSourceStarting(url503, { intervalMs: 50, timeoutMs: 400 });
  assert.equal(r.status, 503); assert.ok(Date.now() - t0 < 1500);
});
test('a source that never answers ends at the timeout and does not hang', async () => {
  // الخادم يقبل الاتصال ولا يردّ
  const t0 = Date.now();
  const r = await waitWhileSourceStarting(urlHang, { intervalMs: 50, timeoutMs: 600, requestTimeoutMs: 200 });
  assert.equal(r.status, null); assert.ok(Date.now() - t0 < 2000);
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

```
cd backend && node --test test/source-probe.test.js
```

المتوقع: يفشل بخطأ `waitWhileSourceStarting is not a function` أو `not exported`.

- [ ] **Step 3: نفّذ الدالة واستدعها**

- **في `source-probe.js`:**
  - طلب `GET` مع `AbortSignal.timeout(requestTimeoutMs)`.
  - تُلغى قراءة الجسم بعد استلام الحالة (`res.body?.cancel()`).
- **في `stream.service.js`:**
  - تُستدعى الدالة فقط إن كان `sourceForProbe.toLowerCase().includes('.m3u8')`.
  - إن انتظرت فعلاً (`waitedMs > 0`)، تكتب سطراً في السجل بـ `log.info({ channelId, waitedMs, status }, 'Waited for HLS source to finish starting')`.
  - المصادر الأخرى لا تمرّ بالدالة إطلاقاً.

- [ ] **Step 4: شغّل كل الاختبارات وتأكد أنها تنجح**

```
cd backend && npm test
```

المتوقع: كل الاختبارات تنجح.

- [ ] **Step 5: Commit**

`fix(stream): انتظار المصدر حين يردّ 503 «جارٍ التشغيل» قبل تشغيل FFmpeg`

---

### Task 3: زر «رابط للوحة فرعية» (واجهة)

**Files:**
- Modify: `frontend/src/api/client.js`، لإضافة:
  - `getRelayFeed = () => api.get('/channels/meta/relay-feed').then(r => r.data)`.
  - `rotateRelayFeed = () => api.post('/channels/meta/relay-feed/rotate').then(r => r.data)`.
- Create: `frontend/src/components/admin/RelayFeedDialog.jsx`
- Modify: `frontend/src/pages/Channels.jsx`، لعرض الزر عند `isAdmin` من `useAuth()`.

**Interfaces:**
- Consumes: مسارا المدير من المهمة 1.

- [ ] **Step 1: نفّذ النافذة والزر**

- **عند الفتح:** تُستدعى `getRelayFeed`، ويُعرض الرابط في حقل للقراءة فقط مع زر «نسخ».
- **عند النسخ:** يُستعمل `navigator.clipboard`. إن لم يتوفر، يُحدَّد النص ليُنسخ يدوياً.
- **زر «تغيير المفتاح»:** يطلب تأكيداً بهذا النص: «الرابط الحالي سيتوقف. القنوات التي استوردتها اللوحات الفرعية تبقى تعمل، لكن أي استيراد جديد يحتاج الرابط الجديد.»
- **سطر الشرح:** «الصقه في اللوحة المحلية في «استيراد من رابط»، واختر القنوات، وفعّل «عند الطلب».»
- **الشكل:** أنماط الأزرار والنوافذ مأخوذة من صفحة القنوات نفسها، ولا مكتبة جديدة.

- [ ] **Step 2: ابنِ الواجهة وتأكد أنها تُبنى بلا أخطاء**

```
docker run --rm -v <repo>/frontend:/app -w /app node:20-slim sh -c "npm ci --silent && npx vite build"
```

يُشغَّل على VPS جيرد، فلا Node محلياً. المتوقع: `built in` بلا أخطاء.

- [ ] **Step 3: Commit**

`feat(ui): زر «رابط للوحة فرعية» في صفحة القنوات`

---

### Task 4: النشر والتحقق الحقيقي

**Files:**
- Modify: `backend/src/data/changelog.js`، لإضافة الإدخال `2026.12.23-3`.
- Modify: `scripts/ubuntu-quick-install.sh`، لجعل `INSTALL_SCRIPT_VERSION="2026.12.23-3"`.

- [ ] **Step 1: سجل التحديثات، ثم Commit، ثم push لـ main**

الرفع مأذون به.

- [ ] **Step 2: النشر على tv.routrx.com**

- **الخلفية:** نسخ الملفات إلى `/opt/streamrelay/backend/src`، ثم `docker compose up -d --force-recreate api worker nginx`.
- **الواجهة:**
  - تُبنى في `node:20-slim` إلى `/tmp/fe-out`.
  - تُنسخ الأصول أولاً، ثم `index.html` آخراً.

- [ ] **Step 3: تحقق من الرئيسية بـ curl**

- `/api/relay-feed.m3u` بلا مفتاح يعطي 404.
- بمفتاح خاطئ يعطي 404.
- بمفتاح بطول آخر يعطي 404.
- بالمفتاح الصحيح يعطي 200 ويحتوي `#EXTM3U` وعدد القنوات النشطة (16).
- لا يحتوي اسم مضيف المزوّد ولا `expires=`.
- بعد `rotate` يعطي الرابط القديم 404 والجديد 200.

- [ ] **Step 4: تحقق السحب المتسلسل من 10.33.10.1**

- اختر قناة «عند الطلب» متوقفة على الرئيسية.
- من السيرفر المحلي، اطلب رابطها من القائمة. المتوقع:
  1. 503 أولاً.
  2. ثم 200 خلال ثوانٍ.
  3. ثم مقطع `.ts` يُحمَّل.
- شغّل `ffmpeg -i <رابط القائمة> -t 20 -c copy -f null -` بعد `waitWhileSourceStarting`. يمكن ذلك بسكربت node صغير داخل حاوية sr-api المحلية من نسخة `/tmp`، أو بانتظار يدوي. المتوقع: لا «Error opening input».

- [ ] **Step 5: سلّم للمستخدم**

- يضغط «تحديث الآن» في اللوحة المحلية، لأن انتظار 503 يعيش فيها.
- ثم يستورد الرابط.
- ثم أتحقق من قناة محلية تعمل من الرئيسية حتى النهاية.
