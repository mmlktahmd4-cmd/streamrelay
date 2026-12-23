// محلل صفحات «يلا كورة»: جدول مباريات اليوم وأحداث المباراة.
// دوال نقية بلا شبكة — تُختبر على لقطات HTML حقيقية في test/fixtures.
// المصدر يكتب الموعد بتوقيت القاهرة، ويضع الفريق الأول (المضيف) يميناً: right = home، left = away.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decode(text) {
  return String(text || '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      const key = e.toLowerCase();
      if (ENTITIES[key] !== undefined) return ENTITIES[key];
      if (key.startsWith('#x')) return String.fromCodePoint(parseInt(key.slice(2), 16));
      if (key.startsWith('#')) return String.fromCodePoint(parseInt(key.slice(1), 10));
      return m;
    });
}

function clean(text) {
  return decode(String(text || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function fixUrl(src) {
  const url = decode(src).replace(/\\/g, '/').trim();
  if (!url) return null;
  if (url.startsWith('//')) return `https:${url}`;
  return url;
}

function parseScore(raw) {
  const value = clean(raw);
  return /^\d+$/.test(value) ? Number(value) : null;
}

function cairoOffsetMinutes(utcMs) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', timeZoneName: 'longOffset' })
    .formatToParts(new Date(utcMs));
  const name = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT+02:00';
  const m = name.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 120;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
}

/** «2026-12-23» + «18:00» بتوقيت القاهرة → ISO بتوقيت UTC (يحترم التوقيت الصيفي في مصر). */
export function cairoToIso(dateYmd, hhmm) {
  const d = String(dateYmd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const t = String(hhmm || '').match(/(\d{1,2}):(\d{2})/);
  if (!d || !t) return null;
  const asUtc = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  let offset = cairoOffsetMinutes(asUtc - 120 * 60000);
  offset = cairoOffsetMinutes(asUtc - offset * 60000);
  return new Date(asUtc - offset * 60000).toISOString();
}

function statusOf(cls) {
  if (/\blive\b|\bnow\b/i.test(cls)) return 'live';
  if (/\bfinish/i.test(cls)) return 'finished';
  return 'upcoming';
}

function parseTeam(block, side) {
  const m = block.match(new RegExp(`<div class="teams team${side}">([\\s\\S]*?)</div>`));
  if (!m) return { name: '', logo: null, score: null };
  const name = clean(m[1].match(/<p>([\s\S]*?)<\/p>/)?.[1]);
  const logo = fixUrl(m[1].match(/<img[^>]*\ssrc="([^"]+)"/)?.[1] || '');
  return { name, logo, score: null };
}

/** جدول المباريات من صفحة match-center. date = تاريخ الصفحة (YYYY-MM-DD) بتوقيت القاهرة. */
export function parseMatchList(html, { date } = {}) {
  const src = String(html || '');
  const tours = [];
  const tourRe = /class="[^"]*\bmatchCard\b[^"]*"[\s\S]*?<a class="tourTitle"[^>]*>([\s\S]*?)<\/a>/g;
  let t;
  while ((t = tourRe.exec(src))) {
    tours.push({
      at: t.index,
      name: clean(t[1].match(/<h2>([\s\S]*?)<\/h2>/)?.[1]),
      logo: fixUrl(t[1].match(/<img[^>]*\ssrc="([^"]+)"/)?.[1] || ''),
    });
  }

  const matches = [];
  const starts = [];
  const matchRe = /<div liveScoreMatchId="(\d+)" class="([^"]*)"/g;
  let m;
  while ((m = matchRe.exec(src))) starts.push({ at: m.index, id: m[1], cls: m[2] });

  starts.forEach((s, i) => {
    const block = src.slice(s.at, starts[i + 1]?.at ?? s.at + 20000);
    const tour = [...tours].reverse().find((x) => x.at < s.at);
    const home = parseTeam(block, 'A');
    const away = parseTeam(block, 'B');
    const scores = [...block.matchAll(/<span class="score">([\s\S]*?)<\/span>/g)].map((x) => parseScore(x[1]));
    home.score = scores[0] ?? null;
    away.score = scores[1] ?? null;
    const channel = clean(block.match(/class="channel[^"]*">([\s\S]*?)<\/div>/)?.[1]);
    const time = clean(block.match(/<span class="time">([\s\S]*?)<\/span>/)?.[1]);
    if (!home.name || !away.name) return;
    matches.push({
      id: s.id,
      href: decode(block.match(/<a href="([^"]+)"/)?.[1] || ''),
      tour: tour?.name || '',
      tour_logo: tour?.logo || null,
      home,
      away,
      status: statusOf(s.cls),
      status_text: clean(block.match(/class="matchStatus">([\s\S]*?)<\/div>/)?.[1]),
      kickoff: cairoToIso(date, time),
      channel_name: channel || null,
    });
  });
  return matches;
}

const EVENT_TYPES = [['goal', 'goal'], ['yellowCard', 'yellow'], ['redCard', 'red'], ['sub', 'sub']];

/** أحداث المباراة من صفحة التفاصيل، تصاعدياً بالدقيقة. */
export function parseMatchEvents(html) {
  const src = String(html || '');
  const start = src.indexOf('class="eventsTtl"');
  if (start < 0) return [];
  const ulStart = src.indexOf('<ul', start);
  const ulEnd = src.indexOf('</ul>', ulStart);
  if (ulStart < 0 || ulEnd < 0) return [];
  const list = src.slice(ulStart, ulEnd);

  const events = [];
  for (const li of list.matchAll(/<li class="([^"]*)">([\s\S]*?)<\/li>/g)) {
    const cls = li[1];
    const sideMatch = cls.match(/\b(left|right)\b/);
    const kind = EVENT_TYPES.find(([c]) => new RegExp(`\\b${c}\\b`).test(cls));
    if (!sideMatch || !kind) continue;
    const body = li[2];
    const minute = parseInt(clean(body.match(/class="min">([\s\S]*?)<\/div>/)?.[1]), 10);
    const desc = body.match(/class="description">([\s\S]*?)<\/p>/)?.[1] || '';
    const event = { minute: Number.isFinite(minute) ? minute : 0, side: sideMatch[1] === 'right' ? 'home' : 'away', type: kind[1] };
    if (kind[1] === 'sub') {
      event.text = clean(desc.match(/class="subIn">([\s\S]*?)<\/span>/)?.[1]);
      event.out = clean(desc.match(/class="subOut">([\s\S]*?)<\/span>/)?.[1]);
    } else {
      const assist = clean(desc.match(/class="assister">([\s\S]*?)<\/span>/)?.[1]).replace(/^\(|\)$/g, '').trim();
      event.text = clean(desc.replace(/<span class="assister">[\s\S]*?<\/span>/, ''));
      if (assist) event.assist = assist;
    }
    events.push(event);
  }
  return events.sort((a, b) => a.minute - b.minute);
}
