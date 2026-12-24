// بقايا HLS لقناة متوقفة: nginx يخدم index.m3u8 القديم من القرص، فيرى المشاهد (أو لوحة فرعية) بثاً مجمّداً
// ولا يصل الطلب إلى الـAPI ليشغّل القناة. الكنس يحذف البقايا القديمة فقط، لا مجلد قناة تبدأ الآن.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { purgeStoppedHlsLeftovers } from '../src/utils/hls-leftovers.js';

async function makeDir(root, key, ageSec) {
  const dir = path.join(root, key);
  await fs.mkdir(dir, { recursive: true });
  const m3u8 = path.join(dir, 'index.m3u8');
  await fs.writeFile(m3u8, '#EXTM3U\n#EXTINF:6,\nseg_1.ts\n');
  await fs.writeFile(path.join(dir, 'seg_1.ts'), 'x');
  const t = new Date(Date.now() - ageSec * 1000);
  await fs.utimes(m3u8, t, t);
  return dir;
}

const exists = (p) => fs.stat(p).then(() => true, () => false);

test('يحذف بقايا قناة متوقفة قديمة، ويترك قناة كتبت قائمتها للتو', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hls-'));
  const stale = await makeDir(root, 'aaaaaaaa-0000-0000-0000-000000000001', 600);
  const fresh = await makeDir(root, 'aaaaaaaa-0000-0000-0000-000000000002', 2);
  const removed = await purgeStoppedHlsLeftovers([
    { id: 'aaaaaaaa-0000-0000-0000-000000000001', slug: 'bein-7' },
    { id: 'aaaaaaaa-0000-0000-0000-000000000002', slug: 'bein-8' },
    { id: 'aaaaaaaa-0000-0000-0000-000000000003', slug: 'no-dir' },
  ], root);
  assert.equal(removed, 1);
  assert.equal(await exists(stale), false);
  assert.equal(await exists(fresh), true);
});

test('يحذف مجلد الـslug القديم أيضاً، ولا يخرج من مجلد HLS', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hls-'));
  const bySlug = await makeDir(root, 'bein-7', 600);
  const outside = await makeDir(path.dirname(root), path.basename(root) + '-outside', 600);
  const removed = await purgeStoppedHlsLeftovers([
    { id: 'aaaaaaaa-0000-0000-0000-000000000009', slug: 'bein-7' },
    { id: '..', slug: `../${path.basename(outside)}` },
  ], root);
  assert.equal(removed, 1);
  assert.equal(await exists(bySlug), false);
  assert.equal(await exists(outside), true);
});

test('قائمة فارغة أو مجلد HLS غير موجود لا يرمي', async () => {
  assert.equal(await purgeStoppedHlsLeftovers([], '/nonexistent-hls-root'), 0);
  assert.equal(await purgeStoppedHlsLeftovers([{ id: 'x', slug: 'y' }], '/nonexistent-hls-root'), 0);
});
