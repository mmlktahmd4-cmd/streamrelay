// مقاطع وقوائم HLS تُرسل بحجم معلن: بدونه يظن FFmpeg (في لوحة فرعية تسحب من هنا) أن كل ملف انقطع
// فيطبع «Will reconnect ... End of file» مع كل ملف، واللوحة تعدّ ذلك عطلاً وتوقف القناة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sendLocalHlsFile } from '../src/services/hls-relay.service.js';

function fakeReply() {
  const headers = {};
  return {
    headers,
    header(k, v) { headers[k.toLowerCase()] = String(v); return this; },
    send(body) { this.body = body; return this; },
  };
}

test('القائمة والمقطع يُرسلان مع Content-Length بحجم الملف', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hls-'));
  const m3u8 = path.join(dir, 'index.m3u8');
  const ts = path.join(dir, 'seg_1.ts');
  fs.writeFileSync(m3u8, '#EXTM3U\n#EXTINF:6,\nseg_1.ts\n');
  fs.writeFileSync(ts, Buffer.alloc(188 * 10, 0x47));
  for (const [p, f, size] of [[m3u8, 'index.m3u8', fs.statSync(m3u8).size], [ts, 'seg_1.ts', 1880]]) {
    const reply = fakeReply();
    await sendLocalHlsFile(reply, p, f, null);
    assert.equal(reply.headers['content-length'], String(size), f);
    reply.body?.destroy?.();
  }
});
