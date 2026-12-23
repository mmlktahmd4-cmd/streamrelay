# خطة تنفيذ جدول مباريات اليوم

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** قسم «مباريات اليوم» في تطبيق أندرويد. يعرض أهم المباريات بنتيجتها الحية، والقناة الناقلة من اللوحة تُشغَّل بضغطة. وصفحة تفاصيل فيها الأحداث، وتتحدث وحدها.

**Architecture:**
- **الخلفية:** تقرأ صفحات «يلا كورة» بمحلل نقي `utils/yallakora-parse.js`، وتخزّنها مؤقتاً في `services/matches.service.js`، وتقدّمها عبر `GET /api/matches/today` و`GET /api/matches/:id`.
- **التطبيق (2.5.0):** يعرض شريطاً في الرئيسية، وشاشة `Screen.Match`.

**Tech Stack:** Node 20 + Fastify، و`node --test`، وKotlin + Compose + Media3.

**Spec:** `docs/superpowers/specs/2026-12-23-match-schedule-design.md`

## Global Constraints

- **ترتيب جانبي الأحداث في المصدر:** `right` = الفريق الأول (المضيف، teamA)، و`left` = الثاني (الضيف). مقيس على مباراة تشيلسي وأستون فيلا.
- **ترتيب الأحداث:** المصدر يعرضها من الأحدث للأقدم. الواجهة البرمجية تعيدها تصاعدياً بالدقيقة، وبلا حدث `referee`.
- **التوقيت:** موعد المصدر بتوقيت `Africa/Cairo`، ويُحوَّل إلى ISO UTC عبر Intl.
- **الأحداث المدعومة:**
  - `goal`: يحمل `text` = اسم اللاعب، و`assist` إن وُجد.
  - `yellow` و`red`: يحملان `text`.
  - `sub`: يحمل `text` = الداخل، و`out` = الخارج.
- **حالة الفشل:** `/api/matches/today` لا يرمي أبداً. عند الفشل يعيد آخر نجاح مع `stale: true`، أو `{matches: []}`.
- **التطبيق مع سيرفر قديم:** إن ردّ السيرفر 404 على `/matches/today` يختفي القسم.
- **تثبيت النسخة الجديدة:** APK بنفس الشهادة `69:BD:52:E1…`، وversionCode = 250 أكبر من 240، ويُفحص بـ `apksigner` و`aapt2` و`unzip -tq` قبل النشر.
- **التشكيلة مؤجّلة:** المصدر يحمّلها بطلب AJAX منفصل، وقسمها فارغ في الصفحة.

## Review Focus

1. **مباراة بلا قناة أو بخانة قناة فارغة:** `channel_name` = null و`channel_id` = null، والبطاقة تفتح التفاصيل. الاختبار في المهمة 1.
2. **النتيجة `-` قبل البدء:** `score` = null لا الصفر. الاختبار في المهمة 1.
3. **قناة «beIN SPORTS 1» لا تطابق «beIN SPORTS 10» ولا «beIN SPORTS 1 2» الخاطئة:** المطابقة بالرقم الأول فقط بعد العلامة. الاختبار في المهمة 2.
4. **المصدر يردّ HTML غير متوقع (بلا مباريات):** قائمة فارغة لا استثناء. الاختبار في المهمة 1.
5. **التطبيق مع لوحة قديمة:** لا خطأ ظاهر. يُتحقق منه بتشغيل التطبيق على 10.33.10.1 قبل تحديثها.

---

### Task 1: المحلل النقي

**Files:**
- Create: `backend/src/utils/yallakora-parse.js`
- Test: `backend/test/yallakora-parse.test.js`
- Fixtures: `backend/test/fixtures/yallakora-*.html.gz`

**Interfaces:**
- Produces: `parseMatchList(html, { now = new Date() } = {}) => Array<{ id, href, tour, tour_logo, home:{name,logo,score}, away:{...}, status:'upcoming'|'live'|'finished', status_text, kickoff, channel_name }>`.
- Produces: `parseMatchEvents(html) => Array<{ minute:number, side:'home'|'away', type, text, assist?, out? }>`.
- Produces: `cairoToIso(dateYmd, hhmm) => string`.

- [ ] **Step 1: الاختبارات أولاً**
  - **لقطة اليوم:**
    - 11 مباراة.
    - مباراة 115361 هي «أهلي جدة» ضد «النصر»، و`channel_name` = «ثمانية 1»، و`status` = 'upcoming'، و`home.score` = null.
    - مباراة 114860 `channel_name` = null.
    - `tour` للمباراة 112164 = «الدوري المصري».
  - **لقطة المنتهية:** مباراة 115078 `status` = 'finished'، والنتيجة 0 مقابل 2.
  - **التفاصيل:**
    - الأحداث مرتبة تصاعدياً.
    - أول هدف دقيقته 37 و`side` = 'away'، و`text` = «اليسون»، و`assist` = «يوهان مانزامبي».
    - حدث `sub` في الدقيقة 88 `text` = «ارون وان بيساكا» و`out` = «نيكولاس جاكسون».
    - لا حدث `referee`.
  - **الحالات الحدّية:** `parseMatchList('<html></html>')` = []. `cairoToIso('2026-12-23','18:00')` = `'2026-12-23T16:00:00.000Z'`.
- [ ] **Step 2: التنفيذ حتى تنجح.** ثم Commit `feat(matches): محلل جدول يلا كورة وأحداث المباراة`.

### Task 2: الخدمة والمطابقة والمسارات

**Files:**
- Create: `backend/src/utils/match-channel.js`، وفيه `normalizeChannelName` و`channelBrandAndNumber` و`matchChannel` و`rankImportant`.
- Create: `backend/src/services/matches.service.js`
- Create: `backend/src/routes/match.routes.js`، بـ prefix `/api/matches` وخلف `authenticate`.
- Modify: `backend/src/index.js`
- Test: `backend/test/match-channel.test.js`

**Interfaces:**
- `matchChannel(sourceName, channels:[{id,name}], overrides={}) => id|null`.
- `rankImportant(matches) => matches`: تصفية وترتيب حسب قاعدة التصميم.

- [ ] **Step 1: اختبارات المطابقة والترتيب**
  - **أسماء يجب أن تتطابق:**
    - «beIN SPORTS HD 1» و«beIN SPORTS 1» يطابقان «⚽ beIN SPORTS 1ടⅾ 2».
    - «beIN SPORTS 2» يطابق «⚽ beIN SPORTS 2ടⅾ 2» لا قناة 1.
    - «ثمانية 1» يطابق «Thmanyah 1».
    - «دبي الرياضية 1» يطابق «Dubai Sports 1».
    - «Oman Sports» يطابق «Oman Sports TV (1080p)» لأنها قناة وحيدة للعلامة.
  - **أسماء يجب ألا تتطابق:**
    - «beIN SPORTS 1» لا يطابق «beIN SPORTS 10».
    - «ON Sport» لا يطابق شيئاً إن لم توجد قناة له.
  - **التصحيح اليدوي:** `overrides` يغلب.
  - **الترتيب:**
    - الجارية قبل غيرها.
    - ذات القناة قبل غيرها.
    - تُحذف مباراة بلا قناة ومن بطولة غير كبرى.
- [ ] **Step 2: التنفيذ**
  - الخدمة تجلب بـ `fetch` ومهلة 10 ثوانٍ وUser-Agent متصفح، وتستعمل ذاكرة مؤقتة ووعداً مشتركاً.
  - `today()` تعيد `{updated_at, stale, matches}` بعد المطابقة على القنوات النشطة العامة، وبعد `rankImportant`.
  - `detail(id)` تأخذ المباراة من قائمة اليوم المخزنة، ثم تجلب `https://www.yallakora.com<href>` وتضيف `events`. المباراة غير الموجودة تعطي 404.
- [ ] **Step 3: التحقق.** `npm test` ينجح. ثم Commit `feat(matches): خدمة مباريات اليوم وربطها بقنوات اللوحة`.

### Task 3: تطبيق أندرويد 2.5.0

**Files:**
- Modify: `android-app/app/src/main/java/com/streamrelay/tv/Api.kt`، لإضافة `Match` و`MatchTeam` و`MatchEvent` و`matchesToday(): List<Match>?` و`matchDetail(id): Match?`.
- Create: `ui/MatchesRow.kt`، و`ui/MatchScreen.kt`.
- Modify: `ui/HomeScreen.kt`، لإضافة الشريط في الرأس ومعامل `onOpenMatch`.
- Modify: `MainActivity.kt`، لإضافة `Screen.Match(id)` والتنقل.
- Modify: `app/build.gradle.kts`، لجعل versionCode = 250 وversionName = "2.5.0".

- [ ] **Step 1: التنفيذ.**
  - الضغط على البطاقة يشغّل القناة بـ `onPlay(channel, channels)` إن كان `channel_id` بين القنوات المحمّلة، وإلا يفتح التفاصيل.
  - زر «التفاصيل» يفتح `Screen.Match`.
  - الرئيسية تحدّث القائمة كل 60 ثانية، وصفحة التفاصيل كل 30 ثانية.
- [ ] **Step 2: البناء على VPS.** `build-on-server.sh` مع المفتاح، ثم فحص الشهادة والنسخة وسلامة الملف. ثم Commit `feat(app): جدول مباريات اليوم 2.5.0`.

### Task 4: النشر والتحقق

- [ ] **السجل:** changelog `2026.12.23-4` وINSTALL_SCRIPT_VERSION، ثم push.
- [ ] **الخلفية:** نشرها على tv.routrx.com، ثم `curl /api/matches/today` بحساب المشاهد. المتوقع: 200 ومباريات بقنواتها.
- [ ] **التطبيق:** نشر APK في `public/app/StreamRelay.apk` على tv.routrx.com، وتحديث إصدار GitHub `app-latest`، ثم التحقق من التنزيل والشهادة.
