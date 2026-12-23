// قائمة اللوحة الفرعية: لوحة محلية تستورد قنوات هذه اللوحة وتعيد بثها.
// الرابط محمي بمفتاح سري؛ روابط القنوات داخله دائمة (بلا توقيع زمني) ولا تكشف مصدر المزوّد.
import crypto from 'crypto';
import { query } from '../db/pool.js';
import { getPublicUrls } from './public-url.service.js';

const SETTINGS_KEY = 'relay_feed';

function trimSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

// قيم السمات: بلا " (تُنهي القيمة) وبلا فاصلة (محلل الاستيراد يأخذ الاسم بعد أول فاصلة في السطر)
function attrValue(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').replace(/"/g, "'").replace(/,/g, '،').trim();
}

function absoluteLogo(logo, baseUrl) {
  const raw = String(logo || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw.replace(/,/g, '%2C');
  return `${trimSlash(baseUrl)}/${raw.replace(/^\/+/, '')}`.replace(/,/g, '%2C');
}

export function buildRelayFeedM3U(channels, { hlsBase, baseUrl }) {
  const base = trimSlash(hlsBase);
  const lines = ['#EXTM3U'];
  for (const ch of channels || []) {
    const attrs = [`tvg-id="${attrValue(ch.id)}"`];
    const logo = absoluteLogo(ch.logo_url, baseUrl);
    if (logo) attrs.push(`tvg-logo="${attrValue(logo)}"`);
    if (ch.category_name) attrs.push(`group-title="${attrValue(ch.category_name)}"`);
    const name = String(ch.name || '').replace(/[\r\n]+/g, ' ').trim() || String(ch.id);
    lines.push(`#EXTINF:-1 ${attrs.join(' ')},${name}`);
    lines.push(`${base}/${encodeURIComponent(ch.id)}/index.m3u8`);
  }
  return `${lines.join('\n')}\n`;
}

export function relayTokenMatches(given, stored) {
  if (typeof given !== 'string' || typeof stored !== 'string') return false;
  if (!given || !stored) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(stored);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function readRelayFeedToken() {
  const result = await query('SELECT value FROM settings WHERE key = $1', [SETTINGS_KEY]);
  const token = result.rows[0]?.value?.token;
  return typeof token === 'string' && token ? token : null;
}

async function saveRelayFeedToken(token) {
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [SETTINGS_KEY, JSON.stringify({ token, updated_at: new Date().toISOString() })]
  );
}

function feedUrl(token) {
  return `${trimSlash(getPublicUrls().baseUrl)}/api/relay-feed.m3u?key=${token}`;
}

export async function getRelayFeedUrl() {
  let token = await readRelayFeedToken();
  if (!token) {
    token = crypto.randomBytes(32).toString('hex');
    await saveRelayFeedToken(token);
  }
  return feedUrl(token);
}

export async function rotateRelayFeedToken() {
  const token = crypto.randomBytes(32).toString('hex');
  await saveRelayFeedToken(token);
  return feedUrl(token);
}

export async function listRelayFeedChannels() {
  const result = await query(
    `SELECT c.id, c.name, c.logo_url, cat.name AS category_name
     FROM channels c
     LEFT JOIN categories cat ON cat.id = c.category_id
     WHERE c.is_active = true
     ORDER BY c.sort_order, c.name`
  );
  return result.rows;
}

export async function renderRelayFeed() {
  const urls = getPublicUrls();
  const channels = await listRelayFeedChannels();
  return buildRelayFeedM3U(channels, { hlsBase: urls.hlsBase, baseUrl: urls.baseUrl });
}
