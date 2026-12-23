// قائمة اللوحة الفرعية: روابط دائمة بلا توقيع، تُقرأ بمحلل الاستيراد نفسه، ومفتاح لا يُخدع
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRelayFeedM3U, relayTokenMatches } from '../src/services/relay-feed.service.js';
import { parseM3UContent } from '../src/services/channel.service.js';

test('كل قناة برابط دائم بلا توقيع', () => {
  const m3u = buildRelayFeedM3U(
    [{ id: 'aaaaaaaa-0000-0000-0000-000000000001', name: 'beIN 1', category_name: 'رياضة' }],
    { hlsBase: 'https://tv.routrx.com/api/hls/', baseUrl: 'https://tv.routrx.com' },
  );
  const [e] = parseM3UContent(m3u);
  assert.equal(e.url, 'https://tv.routrx.com/api/hls/aaaaaaaa-0000-0000-0000-000000000001/index.m3u8');
  assert.equal(e.name, 'beIN 1');
  assert.equal(e.group, 'رياضة');
  assert.ok(!m3u.includes('expires=') && !m3u.includes('sig='));
  assert.ok(m3u.startsWith('#EXTM3U'));
});

test('علامات التنصيص والفواصل في الأسماء لا تُفسد السطر', () => {
  const m3u = buildRelayFeedM3U(
    [{ id: 'x1', name: 'قناة "أ", ب', category_name: 'ع"ام' }],
    { hlsBase: 'https://h/api/hls', baseUrl: 'https://h' },
  );
  const [e] = parseM3UContent(m3u);
  assert.equal(e.name, 'قناة "أ", ب');
  assert.equal(e.url, 'https://h/api/hls/x1/index.m3u8');
});

test('الشعار النسبي يصير مطلقاً والمطلق يبقى', () => {
  const m3u = buildRelayFeedM3U(
    [
      { id: 'a', name: 'A', logo_url: '/api/images/a.png' },
      { id: 'b', name: 'B', logo_url: 'https://cdn/x.png' },
    ],
    { hlsBase: 'https://h/api/hls', baseUrl: 'https://h/' },
  );
  const [a, b] = parseM3UContent(m3u);
  assert.equal(a.logo_url, 'https://h/api/images/a.png');
  assert.equal(b.logo_url, 'https://cdn/x.png');
});

test('مطابقة المفتاح: صحيح، خاطئ، طول مختلف، غائب، فارغ', () => {
  const t = 'ab'.repeat(32);
  assert.equal(relayTokenMatches(t, t), true);
  assert.equal(relayTokenMatches('cd'.repeat(32), t), false);
  assert.equal(relayTokenMatches('ab', t), false);
  assert.equal(relayTokenMatches(undefined, t), false);
  assert.equal(relayTokenMatches('', ''), false);
  assert.equal(relayTokenMatches('', null), false);
});
