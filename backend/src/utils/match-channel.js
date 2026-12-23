// مطابقة «القناة الناقلة» في جدول المباريات مع قنوات اللوحة، وترتيب أهم مباريات اليوم.
// القاعدة: نفس العلامة (beIN، ثمانية، دبي...) ونفس الرقم الأول بعدها. بلا رقم: تُقبل فقط إن كانت للعلامة قناة واحدة.

const BRANDS = [
  ['bein', /\bbein\b|بي ?ان/],
  ['thmanyah', /thmanyah|thamanyah|thmanya|ثمانيه/],
  ['ssc', /\bssc\b|اس اس سي/],
  ['onsport', /\bon ?sports?\b|اون سبورت|اون تايم سبورت/],
  ['alkass', /al ?kass|الكاس/],
  ['adsports', /\bad sports?\b|abu ?dhabi|ابو ?ظبي/],
  ['dubai', /dubai|دبي/],
  ['sharjah', /sharjah|الشارقه/],
  ['bahrain', /bahrain|البحرين/],
  ['oman', /\boman\b|عمان/],
  ['ktv', /\bktv\b|kuwait|الكويت/],
  ['mbc', /\bmbc\b|ام بي سي/],
];

export function normalizeChannelName(name) {
  return String(name || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '') // تشكيل وتطويل
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/\b24\s*[/x-]\s*7\b/g, ' ') // «Not 24/7» وصف لا رقم قناة
    .replace(/[^a-z0-9\u0621-\u064A]+/g, ' ')
    .replace(/\b\d{3,4}p\b|\b[48]k\b|\b(?:f|u)?hd\b|\bsd\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function channelBrandAndNumber(name) {
  const norm = normalizeChannelName(name);
  for (const [brand, re] of BRANDS) {
    const m = norm.match(re);
    if (!m) continue;
    const after = norm.slice(m.index + m[0].length);
    const num = after.match(/\b(\d{1,2})\b/);
    return { brand, num: num ? Number(num[1]) : null };
  }
  return { brand: null, num: null };
}

export function matchChannel(sourceName, channels, overrides = {}) {
  if (!sourceName) return null;
  const list = channels || [];
  const manual = overrides?.[sourceName];
  if (manual && list.some((c) => c.id === manual)) return manual;

  const src = channelBrandAndNumber(sourceName);
  if (!src.brand) return null;
  const candidates = list
    .map((c) => ({ id: c.id, ...channelBrandAndNumber(c.name) }))
    .filter((c) => c.brand === src.brand);
  if (src.num !== null) {
    const exact = candidates.find((c) => c.num === src.num);
    if (exact) return exact.id;
    if (src.num === 1 && candidates.length === 1 && candidates[0].num === null) return candidates[0].id;
    return null;
  }
  return candidates.length === 1 ? candidates[0].id : null;
}

const BIG_TOURS = /الانجليزي|الإنجليزي|الاسباني|الإسباني|الايطالي|الإيطالي|الالماني|الألماني|الفرنسي|ابطال|أبطال|الاوروبي|الأوروبي|الدوري السعودي|روشن|الدوري المصري|كاس العالم|كأس العالم|امم|أمم|كاس اسيا|كأس آسيا|كاس الملك|كأس الملك|السوبر/;

/** يحذف ما لا قناة له وليس من بطولة كبرى، ثم: الجارية، فذات القناة، فالبطولات الكبرى — كلٌّ بالموعد. */
export function rankImportant(matches) {
  const group = (m) => (m.status === 'live' ? 0 : m.channel_id ? 1 : 2);
  return (matches || [])
    .filter((m) => m.channel_id || BIG_TOURS.test(m.tour || ''))
    .sort((a, b) => group(a) - group(b) || String(a.kickoff || '').localeCompare(String(b.kickoff || '')));
}
