// كنس بقايا HLS لقنوات متوقفة.
// nginx يخدم /api/hls/<id>/index.m3u8 من القرص متى وُجد الملف، ولا يمرّر للـAPI إلا إن غاب.
// فإن بقي ملف قائمة قديم بعد إيقاف قناة «عند الطلب»: يتلقى المشاهد (أو لوحة فرعية تسحب منا)
// مقاطع قديمة لا تتجدد فيبدو البث مخزّناً، ولا يصل الطلب للـAPI ليرد 503 ويشغّل القناة.

import fs from 'fs/promises';
import path from 'path';

/** قائمة لم تُكتب منذ هذه المدة = بقايا، لا قناة تبدأ الآن (FFmpeg يعيد كتابتها كل ثوانٍ). */
export const STALE_PLAYLIST_MS = 60_000;

/**
 * يحذف مجلدات HLS (بالمعرّف والـslug) للقنوات المعطاة إن كانت قائمتها قديمة.
 * @param {{id?: string, slug?: string}[]} channels قنوات متوقفة
 * @param {string} hlsRoot مجلد HLS
 * @returns {Promise<number>} عدد المجلدات المحذوفة
 */
export async function purgeStoppedHlsLeftovers(channels, hlsRoot, { staleMs = STALE_PLAYLIST_MS, now = Date.now() } = {}) {
  let removed = 0;
  for (const ch of channels || []) {
    for (const key of [ch?.id, ch?.slug]) {
      if (!key || typeof key !== 'string' || key !== path.basename(key) || key === '.' || key === '..') continue;
      const dir = path.join(hlsRoot, key);
      let mtimeMs;
      try {
        mtimeMs = (await fs.stat(path.join(dir, 'index.m3u8'))).mtimeMs;
      } catch {
        continue;
      }
      if (now - mtimeMs < staleMs) continue;
      try {
        await fs.rm(dir, { recursive: true, force: true });
        removed += 1;
      } catch {
        /* ignore */
      }
    }
  }
  return removed;
}
