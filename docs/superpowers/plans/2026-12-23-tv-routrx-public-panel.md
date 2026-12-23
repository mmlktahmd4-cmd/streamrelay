# خطة تنفيذ: لوحة بث مستقلة على tv.routrx.com

> **للمنفّذ:** نفّذ المهام بالترتيب؛ كل مهمة تنتهي بفحص يُرى ناتجه قبل التالية.

**الهدف:** نسخة StreamRelay المثبّتة في `/opt/streamrelay` على `163.172.108.111` تعمل على `https://tv.routrx.com` دون أي منفذ مكشوف ودون المساس بـ RouterX.

**البنية:** حاويات `sr-*` تنشر nginx الخاص بها على `172.17.0.1:8095` فقط؛ `gerd-nginx` يمرّر `tv.routrx.com` إليه بكتلتين تُلحقان بـ `radd-chat.conf`؛ شهادة Let's Encrypt منفصلة بطريقة webroot.

**التقنيات:** Docker Compose، nginx، certbot (حاوية)، SSH بمفتاح `deploy/cloud/.ssh_key_new`.

**التصميم:** `docs/superpowers/specs/2026-12-23-tv-routrx-public-panel-design.md`

## قيود عامة
- لا `docker compose up/recreate/stop` لأي حاوية `gerd-*`؛ التعديل على `gerd-nginx` = كتابة في نفس الملف + `nginx -t` + `nginx -s reload` فقط.
- كل تعديل يسبقه نسخة `*.bak-20261223`؛ فشل `nginx -t` = إعادة النسخة فوراً ثم reload.
- بعد كل مهمة: `curl -s -o /dev/null -w %{http_code} https://routrx.com` = `200`.
- لا منفذ للوحة على `0.0.0.0` (فحص `ss -ltnp`).

## ما يجب الانتباه له
1. `172.17.0.1` يجب أن يكون عنوان جسر docker0 فعلاً وإلا فشل الربط بـ 8095.
2. حاوية `gerd-nginx` يجب أن تصل `172.17.0.1:8095` (كما تصل radd على 3000) — يُفحص من داخلها بعد التشغيل.
3. رفع الأفلام: `client_max_body_size` في كتلة 443 يجب أن يطابق ما تقبله اللوحة (يُقرأ من `nginx/` في المستودع).
4. روابط HLS المولَّدة يجب أن تبدأ بـ `https://tv.routrx.com` لا بـ IP.
5. التجديد: `certbot renew` يجدّد الشهادتين؛ بعده `nginx -s reload`.

---

### المهمة 1: تجهيز .env والحاويات خلف 172.17.0.1
- [ ] تأكيد DNS: `getent hosts tv.routrx.com` = `163.172.108.111`.
- [ ] نسخ `.env` ثم ضبط: `STREAMRELAY_HTTP_PORT=172.17.0.1:8095`، `POSTGRES_PUBLISH=127.0.0.1:5432`، `REDIS_PUBLISH=127.0.0.1:6379`، `REDIS_PASSWORD=<32 حرفاً عشوائياً>`، `PUBLIC_BASE_URL=https://tv.routrx.com`، `HLS_BASE_URL=https://tv.routrx.com/api/hls`، `ALLOWED_ORIGINS` تضيف `https://tv.routrx.com`.
- [ ] `docker compose up -d` في `/opt/streamrelay`.
- [ ] فحص: كل `sr-*` تعمل، `ss -ltnp` لا يظهر 5432/6379/8095 على `0.0.0.0`، و`curl http://172.17.0.1:8095/api/health` ينجح، ومن داخل `gerd-nginx` أيضاً.

### المهمة 2: كتلة 80 + الشهادة
- [ ] نسخ `radd-chat.conf`، إلحاق كتلة 80 (`acme-challenge` من `/var/www/certbot` + تحويل https)، `nginx -t`، reload.
- [ ] certbot webroot لـ `tv.routrx.com` على `/opt/gerd/certbot/{www,conf}`.
- [ ] فحص: وجود `conf/live/tv.routrx.com/fullchain.pem`، و`routrx.com` = 200.

### المهمة 3: كتلة 443
- [ ] إلحاق كتلة 443 (الشهادة الجديدة، `proxy_pass http://172.17.0.1:8095`، ترويسات Host/X-Forwarded-*، مهلة 120ث، `client_max_body_size` كالمستودع، دعم websocket)، `nginx -t`، reload.
- [ ] فحص: `https://tv.routrx.com` يعرض اللوحة، `/api/health` = 200، `routrx.com` و`radd.routrx.com` كما كانا.

### المهمة 4: إعداد اللوحة والتجديد والتحقق النهائي
- [ ] ضبط الدومين `tv.routrx.com` و HTTPS من إعدادات اللوحة (API بحساب المدير من `INSTALL-CREDENTIALS.txt`).
- [ ] التجديد: استعمال آلية جيرد إن وُجدت، وإلا cron يومي `certbot renew` ثم `docker exec gerd-nginx nginx -s reload`.
- [ ] فحص نهائي: دخول من الخارج، روابط البث تبدأ بـ `https://tv.routrx.com`، لا منافذ مكشوفة، RouterX سليم.
