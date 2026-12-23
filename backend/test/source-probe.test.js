// فحص «هل المصدر فيلم منتهٍ؟» قبل كل إقلاع — يجب ألا ينتظر تياراً مباشراً لا ينتهي (كان 8ث لكل قناة)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { sourceIsFiniteVod, waitWhileSourceStarting } from '../src/utils/source-probe.js';

let server;
let base;
const hits = { starting: 0, missing: 0 };

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url.startsWith('/live.ts') || req.url.startsWith('/live-noext')) {
      // تيار MPEG-TS مباشر لا ينتهي (مثل روابط Xtream /live/u/p/86.ts)
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      const t = setInterval(() => res.write(Buffer.alloc(188 * 7, 0x47)), 50);
      req.on('close', () => clearInterval(t));
      return;
    }
    // لوحة رئيسية تشغّل قناة «عند الطلب»: 503 ثلاث مرات ثم القائمة
    if (req.url.startsWith('/starting.m3u8')) {
      hits.starting += 1;
      if (hits.starting <= 3) { res.writeHead(503, { 'Retry-After': '2' }); return res.end('{"starting":true}'); }
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na.ts\n');
    }
    if (req.url.startsWith('/stuck503.m3u8')) { res.writeHead(503); return res.end(); }
    if (req.url.startsWith('/hang.m3u8')) { return; } // يقبل الاتصال ولا يردّ أبداً
    if (req.url.startsWith('/gone.m3u8')) { hits.missing += 1; res.writeHead(404); return res.end(); }
    const lists = {
      '/vod.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na.ts\n#EXT-X-ENDLIST\n',
      '/livelist.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na.ts\n',
      '/master.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nvod.m3u8\n',
    };
    if (lists[req.url]) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      return res.end(lists[req.url]);
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server.closeAllConnections?.(); server.close(); });

test('تيار مباشر لا ينتهي يُعرف أنه بث خلال أقل من ثانية ونصف (كان ينتظر 8ث)', async () => {
  for (const path of ['/live.ts', '/live-noext']) {
    const t0 = Date.now();
    assert.equal(await sourceIsFiniteVod(base + path), false);
    assert.ok(Date.now() - t0 < 1500, `${path} استغرق ${Date.now() - t0}ms`);
  }
});

test('قائمة فيلم منتهية = فيلم، وقائمة بث حي = ليست فيلماً، والقائمة الرئيسية تُتبع', async () => {
  assert.equal(await sourceIsFiniteVod(base + '/vod.m3u8'), true);
  assert.equal(await sourceIsFiniteVod(base + '/livelist.m3u8'), false);
  assert.equal(await sourceIsFiniteVod(base + '/master.m3u8'), true);
  assert.equal(await sourceIsFiniteVod(base + '/missing.m3u8'), false);
  assert.equal(await sourceIsFiniteVod(''), false);
});

test('ينتظر أثناء 503 «جارٍ التشغيل» حتى يردّ المصدر 200', async () => {
  const r = await waitWhileSourceStarting(base + '/starting.m3u8', { intervalMs: 50, timeoutMs: 5000 });
  assert.equal(r.status, 200);
  assert.equal(hits.starting, 4);
  assert.ok(r.waitedMs > 0);
});

test('رد 404 لا ينتظر', async () => {
  const r = await waitWhileSourceStarting(base + '/gone.m3u8', { intervalMs: 50 });
  assert.equal(r.status, 404);
  assert.equal(hits.missing, 1);
  assert.equal(r.waitedMs, 0);
});

test('503 دائم ينتهي عند المهلة', async () => {
  const t0 = Date.now();
  const r = await waitWhileSourceStarting(base + '/stuck503.m3u8', { intervalMs: 50, timeoutMs: 400 });
  assert.equal(r.status, 503);
  assert.ok(Date.now() - t0 < 1500, `استغرق ${Date.now() - t0}ms`);
});

test('مصدر لا يردّ إطلاقاً لا يعلّق التشغيل', async () => {
  const t0 = Date.now();
  const r = await waitWhileSourceStarting(base + '/hang.m3u8', { intervalMs: 50, timeoutMs: 600, requestTimeoutMs: 200 });
  assert.equal(r.status, null);
  assert.ok(Date.now() - t0 < 2000, `استغرق ${Date.now() - t0}ms`);
});
