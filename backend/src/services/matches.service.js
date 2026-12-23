// جدول مباريات اليوم: يقرأ «يلا كورة» في السيرفر بذاكرة مؤقتة (لا يُطلب الموقع مع كل مشاهد)،
// ويربط كل مباراة بقناتها في اللوحة. أي فشل في المصدر يعيد آخر نتيجة ناجحة (stale) ولا يُسقط اللوحة.
import { query } from '../db/pool.js';
import { createChildLogger } from '../utils/logger.js';
import { parseMatchList, parseMatchEvents } from '../utils/yallakora-parse.js';
import { matchChannel, rankImportant } from '../utils/match-channel.js';

const log = createChildLogger('matches');
const BASE = 'https://www.yallakora.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const store = new Map(); // key -> { at, ttl, value }
const inflight = new Map(); // key -> Promise

async function fetchHtml(path) {
  const res = await fetch(BASE + path, {
    signal: AbortSignal.timeout(10_000),
    headers: { 'User-Agent': UA, 'Accept-Language': 'ar,en;q=0.8', Accept: 'text/html' },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export function cairoToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** يعيد القيمة المخزنة إن كانت حديثة، وإلا يجلبها (طلب واحد جارٍ لكل مفتاح). الفشل = آخر قيمة + stale. */
async function cached(key, loader, ttlOf) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return { value: hit.value, at: hit.at, stale: false };
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      try {
        const value = await loader();
        store.set(key, { at: Date.now(), ttl: ttlOf(value), value });
      } finally {
        inflight.delete(key);
      }
    })());
  }
  try {
    await inflight.get(key);
    const fresh = store.get(key);
    return { value: fresh.value, at: fresh.at, stale: false };
  } catch (err) {
    log.warn({ key, err: err.message }, 'Match source fetch failed');
    if (hit) return { value: hit.value, at: hit.at, stale: true };
    throw err;
  }
}

function listTtl(matches) {
  const soon = Date.now() + 15 * 60_000;
  const busy = matches.some((m) => m.status === 'live'
    || (m.status === 'upcoming' && m.kickoff && Date.parse(m.kickoff) <= soon));
  return busy ? 60_000 : 300_000;
}

async function rawToday() {
  const date = cairoToday();
  const [y, mo, d] = date.split('-');
  return cached(`list:${date}`, async () => {
    const html = await fetchHtml(`/match-center?date=${mo}/${d}/${y}`);
    const list = parseMatchList(html, { date });
    if (!list.length) log.info({ date }, 'Match source returned no matches');
    return list;
  }, listTtl);
}

async function linkContext() {
  const [channels, overrides] = await Promise.all([
    query('SELECT id, name FROM channels WHERE is_active = true AND is_public = true').then((r) => r.rows),
    query(`SELECT value FROM settings WHERE key = 'match_channel_map'`).then((r) => r.rows[0]?.value || {}).catch(() => ({})),
  ]);
  return { channels, overrides };
}

function publicMatch(m, ctx) {
  const { href, ...rest } = m;
  return { ...rest, channel_id: matchChannel(m.channel_name, ctx.channels, ctx.overrides) };
}

export async function today() {
  let raw;
  try {
    raw = await rawToday();
  } catch {
    return { updated_at: null, stale: true, matches: [] };
  }
  const ctx = await linkContext();
  return {
    updated_at: new Date(raw.at).toISOString(),
    stale: raw.stale,
    matches: rankImportant(raw.value.map((m) => publicMatch(m, ctx))),
  };
}

export async function detail(id) {
  let raw;
  try {
    raw = await rawToday();
  } catch {
    return null;
  }
  const match = raw.value.find((m) => m.id === String(id));
  if (!match) return null;
  let events = [];
  let stale = raw.stale;
  if (match.href) {
    try {
      const ev = await cached(`ev:${match.id}`, async () => parseMatchEvents(await fetchHtml(match.href)),
        () => (match.status === 'live' ? 30_000 : 3_600_000));
      events = ev.value;
      stale = stale || ev.stale;
    } catch {
      stale = true;
    }
  }
  const ctx = await linkContext();
  return { ...publicMatch(match, ctx), events, stale, updated_at: new Date(raw.at).toISOString() };
}
