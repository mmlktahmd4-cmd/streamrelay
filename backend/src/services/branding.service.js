import { query } from '../db/pool.js';
import { createChildLogger } from '../utils/logger.js';

const log = createChildLogger('branding');

export const DEFAULT_BRANDING = {
  app_title: 'StreamRelay TV',
  app_tagline: 'بث داخلي آمن',
  live_watch_notice: 'أنت تشاهد عبر البث الداخلي على شبكة السيرفر',
  vod_watch_notice: 'تشغيل فيلم من السيرفر المحلي',
  viewer_layout: 'grid',
  // شعار فوق البث: طبقة تعرضها المشغّلات فوق الفيديو — لا إعادة ترميز ولا حمل على السيرفر
  overlay_enabled: false,
  overlay_position: 'top-right',
  overlay_size: 12,      // عرض الشعار كنسبة مئوية من عرض الفيديو
  overlay_opacity: 85,   // الشفافية بالمئة
};

export const VIEWER_LAYOUTS = ['grid', 'posters', 'list', 'rows', 'folders'];
export const OVERLAY_POSITIONS = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
export const OVERLAY_SIZE = { min: 4, max: 40 };
export const OVERLAY_OPACITY = { min: 10, max: 100 };
export const OVERLAY_MAX_BYTES = 1024 * 1024; // 1MB — شعار، لا صورة كاملة

const OVERLAY_LOGO_KEY = 'stream_overlay_logo';

function normalizeLayout(value) {
  const v = String(value ?? '').trim();
  return VIEWER_LAYOUTS.includes(v) ? v : DEFAULT_BRANDING.viewer_layout;
}

function normalizePosition(value, fallback) {
  const v = String(value ?? '').trim();
  return OVERLAY_POSITIONS.includes(v) ? v : fallback;
}

function clampInt(value, { min, max }, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const FIELD_LIMITS = {
  app_title: 80,
  app_tagline: 120,
  live_watch_notice: 200,
  vod_watch_notice: 200,
};

function trimText(value, fallback, maxLen) {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  return text.slice(0, maxLen);
}

async function loadStoredBranding() {
  try {
    const result = await query(`SELECT value FROM settings WHERE key = 'branding'`);
    return result.rows[0]?.value || {};
  } catch {
    return {};
  }
}

async function storeBranding(payload) {
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('branding', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(payload)]
  );
}

export async function getBranding() {
  const stored = await loadStoredBranding();
  const version = stored.overlay_logo_version || null;
  return {
    app_title: trimText(stored.app_title, DEFAULT_BRANDING.app_title, FIELD_LIMITS.app_title),
    app_tagline: trimText(stored.app_tagline, DEFAULT_BRANDING.app_tagline, FIELD_LIMITS.app_tagline),
    live_watch_notice: trimText(stored.live_watch_notice, DEFAULT_BRANDING.live_watch_notice, FIELD_LIMITS.live_watch_notice),
    vod_watch_notice: trimText(stored.vod_watch_notice, DEFAULT_BRANDING.vod_watch_notice, FIELD_LIMITS.vod_watch_notice),
    viewer_layout: normalizeLayout(stored.viewer_layout),
    overlay_enabled: stored.overlay_enabled === true,
    overlay_position: normalizePosition(stored.overlay_position, DEFAULT_BRANDING.overlay_position),
    overlay_size: clampInt(stored.overlay_size, OVERLAY_SIZE, DEFAULT_BRANDING.overlay_size),
    overlay_opacity: clampInt(stored.overlay_opacity, OVERLAY_OPACITY, DEFAULT_BRANDING.overlay_opacity),
    // رابط نسبي ثابت مع رقم النسخة — يتغيّر عند رفع شعار جديد فلا يبقى القديم في الكاش
    overlay_url: version ? `/api/branding/overlay-logo?v=${version}` : '',
  };
}

export async function saveBranding(fields = {}) {
  const current = await loadStoredBranding();
  const pick = (key) => (fields[key] === undefined ? current[key] : fields[key]);
  const payload = {
    ...current,
    app_title: trimText(fields.app_title, DEFAULT_BRANDING.app_title, FIELD_LIMITS.app_title),
    app_tagline: trimText(fields.app_tagline, DEFAULT_BRANDING.app_tagline, FIELD_LIMITS.app_tagline),
    live_watch_notice: trimText(fields.live_watch_notice, DEFAULT_BRANDING.live_watch_notice, FIELD_LIMITS.live_watch_notice),
    vod_watch_notice: trimText(fields.vod_watch_notice, DEFAULT_BRANDING.vod_watch_notice, FIELD_LIMITS.vod_watch_notice),
    viewer_layout: normalizeLayout(fields.viewer_layout),
    // حقول الشعار: إن لم تُرسل (واجهة قديمة) تبقى كما هي — لا تُمسح
    overlay_enabled: pick('overlay_enabled') === true,
    overlay_position: normalizePosition(pick('overlay_position'), DEFAULT_BRANDING.overlay_position),
    overlay_size: clampInt(pick('overlay_size'), OVERLAY_SIZE, DEFAULT_BRANDING.overlay_size),
    overlay_opacity: clampInt(pick('overlay_opacity'), OVERLAY_OPACITY, DEFAULT_BRANDING.overlay_opacity),
    updated_at: new Date().toISOString(),
  };

  await storeBranding(payload);
  log.info({ app_title: payload.app_title, overlay_enabled: payload.overlay_enabled }, 'Viewer branding updated');
  return getBranding();
}

// ── صورة الشعار ──
// نتحقق من محتوى الملف نفسه (البايتات الأولى) لا من امتداده أو نوعه المُعلن.
// SVG مرفوض عمداً: قد يحوي سكربتاً يعمل إن فُتح الرابط مباشرة.
function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  return null;
}

export async function saveOverlayLogo(buffer) {
  if (!buffer?.length) throw new Error('لم يصل أي ملف');
  if (buffer.length > OVERLAY_MAX_BYTES) throw new Error('حجم الشعار أكبر من 1 ميغابايت — صغّره ثم أعد الرفع');
  const mime = sniffImageMime(buffer);
  if (!mime) throw new Error('الملف ليس صورة مدعومة — استخدم PNG (يُفضّل بخلفية شفافة) أو JPG أو WEBP');

  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [OVERLAY_LOGO_KEY, JSON.stringify({ mime, size: buffer.length, data: buffer.toString('base64') })]
  );

  const current = await loadStoredBranding();
  // أول رفع يفعّل الشعار تلقائياً — المدير رفعه ليظهر
  const firstUpload = !current.overlay_logo_version;
  await storeBranding({
    ...current,
    overlay_logo_version: Date.now(),
    overlay_enabled: firstUpload ? true : current.overlay_enabled === true,
    updated_at: new Date().toISOString(),
  });
  log.info({ mime, size: buffer.length }, 'Stream overlay logo uploaded');
  return getBranding();
}

export async function deleteOverlayLogo() {
  await query(`DELETE FROM settings WHERE key = $1`, [OVERLAY_LOGO_KEY]);
  const current = await loadStoredBranding();
  const { overlay_logo_version, ...rest } = current;
  await storeBranding({ ...rest, overlay_enabled: false, updated_at: new Date().toISOString() });
  log.info('Stream overlay logo removed');
  return getBranding();
}

export async function getOverlayLogo() {
  try {
    const result = await query(`SELECT value FROM settings WHERE key = $1`, [OVERLAY_LOGO_KEY]);
    const v = result.rows[0]?.value;
    if (!v?.data || !v?.mime) return null;
    return { mime: v.mime, buffer: Buffer.from(v.data, 'base64') };
  } catch {
    return null;
  }
}
