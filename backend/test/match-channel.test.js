// مطابقة «القناة الناقلة» في جدول المباريات مع قنوات اللوحة، وترتيب أهم المباريات
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchChannel, rankImportant } from '../src/utils/match-channel.js';

const channels = [
  { id: 'b1', name: '⚽ beIN SPORTS 1ടⅾ 2' },
  { id: 'b2', name: '⚽ beIN SPORTS 2ടⅾ 2' },
  { id: 'b10', name: 'beIN SPORTS 10' },
  { id: 'th1', name: 'Thmanyah 1' },
  { id: 'd1', name: 'Dubai Sports 1' },
  { id: 'om', name: 'Oman Sports TV (1080p) [Not 24/7]' },
  { id: 'bh1', name: 'Bahrain Sports 1 (720p)' },
  { id: 'bh2', name: 'Bahrain Sports 2 (720p)' },
];

test('القنوات المعروفة تُطابق بالعلامة والرقم', () => {
  assert.equal(matchChannel('beIN SPORTS HD 1', channels), 'b1');
  assert.equal(matchChannel('beIN SPORTS 1', channels), 'b1');
  assert.equal(matchChannel('beIN SPORTS 2', channels), 'b2');
  assert.equal(matchChannel('ثمانية 1', channels), 'th1');
  assert.equal(matchChannel('دبي الرياضية 1', channels), 'd1');
  assert.equal(matchChannel('البحرين الرياضية 2', channels), 'bh2');
  assert.equal(matchChannel('Oman Sports', channels), 'om');
});

test('لا مطابقة خاطئة', () => {
  assert.equal(matchChannel('beIN SPORTS 10', channels), 'b10');
  assert.equal(matchChannel('beIN SPORTS 3', channels), null);
  assert.equal(matchChannel('ON Sport', channels), null);
  assert.equal(matchChannel('Bahrain Sports', channels), null); // قناتان للعلامة بلا رقم = غامض
  assert.equal(matchChannel('', channels), null);
  assert.equal(matchChannel(null, channels), null);
});

test('التصحيح اليدوي يغلب، ويُتجاهل إن كانت القناة غير موجودة', () => {
  assert.equal(matchChannel('ON Sport', channels, { 'ON Sport': 'd1' }), 'd1');
  assert.equal(matchChannel('beIN SPORTS 1', channels, { 'beIN SPORTS 1': 'gone' }), 'b1');
});

test('أهم المباريات: الجارية ثم ذات القناة ثم البطولات الكبرى، والباقي يُحذف', () => {
  const m = (id, extra) => ({ id, status: 'upcoming', channel_id: null, tour: 'دوري ما', kickoff: '2026-12-23T18:00:00.000Z', ...extra });
  const out = rankImportant([
    m('minor'),
    m('big-late', { tour: 'الدوري الإنجليزي الممتاز', kickoff: '2026-12-23T20:00:00.000Z' }),
    m('big-early', { tour: 'دوري أبطال أوروبا', kickoff: '2026-12-23T17:00:00.000Z' }),
    m('chan', { channel_id: 'b1' }),
    m('live-big', { status: 'live', tour: 'الدوري السعودي' }),
    m('live-chan', { status: 'live', channel_id: 'b2', kickoff: '2026-12-23T15:00:00.000Z' }),
  ]);
  assert.deepEqual(out.map((x) => x.id), ['live-chan', 'live-big', 'chan', 'big-early', 'big-late']);
});

test('«24/7» في اسم القناة ليس رقمها', () => {
  assert.equal(matchChannel('عمان الرياضية 1', channels), 'om');
  assert.equal(matchChannel('Oman Sports 1', channels), 'om');
});
