// فحص «هل المصدر فيلم منتهٍ؟» قبل كل إقلاع — يجب ألا ينتظر تياراً مباشراً لا ينتهي (كان 8ث لكل قناة)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { sourceIsFiniteVod } from '../src/utils/source-probe.js';

let server;
let base;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url.startsWith('/live.ts') || req.url.startsWith('/live-noext')) {
      // تيار MPEG-TS مباشر لا ينتهي (مثل روابط Xtream /live/u/p/86.ts)
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      const t = setInterval(() => res.write(Buffer.alloc(188 * 7, 0x47)), 50);
      req.on('close', () => clearInterval(t));
      return;
    }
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
