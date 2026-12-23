// محلل جدول «يلا كورة» على لقطات حقيقية محفوظة من الموقع (2026-12-23 و2026-12-21)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseMatchList, parseMatchEvents, cairoToIso } from '../src/utils/yallakora-parse.js';

const fixture = (name) => zlib.gunzipSync(fs.readFileSync(new URL(`./fixtures/yallakora-${name}.html.gz`, import.meta.url))).toString('utf8');

test('جدول اليوم: الفرق والقناة والحالة والبطولة', () => {
  const list = parseMatchList(fixture('list-today'), { date: '2026-12-23' });
  assert.equal(list.length, 11);
  const m = list.find((x) => x.id === '115361');
  assert.equal(m.home.name, 'أهلي جدة');
  assert.equal(m.away.name, 'النصر');
  assert.equal(m.channel_name, 'ثمانية 1');
  assert.equal(m.status, 'upcoming');
  assert.equal(m.home.score, null);
  assert.equal(m.kickoff, '2026-12-23T16:00:00.000Z');
  assert.match(m.href, /^\/.+\/match\/115361\//);
  assert.ok(m.home.logo.startsWith('https://'));
  assert.equal(list.find((x) => x.id === '114860').channel_name, null);
  assert.equal(list.find((x) => x.id === '112164').tour, 'الدوري المصري');
});

test('مباراة منتهية: الحالة والنتيجة أرقام', () => {
  const m = parseMatchList(fixture('list-finished'), { date: '2026-12-21' }).find((x) => x.id === '115078');
  assert.equal(m.status, 'finished');
  assert.equal(m.home.score, 0);
  assert.equal(m.away.score, 2);
});

test('أحداث المباراة: تصاعدية، بالجهة الصحيحة، بلا حدث الحكم', () => {
  const ev = parseMatchEvents(fixture('detail-finished'));
  const mins = ev.map((e) => e.minute);
  assert.deepEqual(mins, [...mins].sort((a, b) => a - b));
  // النتيجة 0-2: هدفان للضيف (9 و37)
  const goals = ev.filter((e) => e.type === 'goal');
  assert.deepEqual(goals.map((g) => g.minute), [9, 37]);
  assert.deepEqual(goals[0], { minute: 9, side: 'away', type: 'goal', text: 'اليسون', assist: 'يوهان مانزامبي' });
  const sub = ev.find((e) => e.type === 'sub' && e.minute === 88);
  assert.equal(sub.text, 'ارون وان بيساكا');
  assert.equal(sub.out, 'نيكولاس جاكسون');
  assert.equal(sub.side, 'away');
  assert.ok(ev.some((e) => e.type === 'yellow' && e.side === 'home' && e.minute === 90 && e.text === 'فالنتين باركو'));
  assert.ok(ev.some((e) => e.type === 'red'));
  assert.ok(!ev.some((e) => e.type === 'referee'));
});

test('صفحة بلا مباريات تعطي قائمة فارغة، والتوقيت يتحول من القاهرة', () => {
  assert.deepEqual(parseMatchList('<html></html>', { date: '2026-12-23' }), []);
  assert.deepEqual(parseMatchEvents('<html></html>'), []);
  assert.equal(cairoToIso('2026-12-23', '18:00'), '2026-12-23T16:00:00.000Z');
  assert.equal(cairoToIso('2026-07-01', '18:00'), '2026-07-01T15:00:00.000Z');
  assert.equal(cairoToIso('2026-12-23', ''), null);
});
