import { query } from '../db/pool.js';
import { runStreamJob } from './queue.service.js';
import { createChildLogger } from '../utils/logger.js';

const log = createChildLogger('overlay-apply');

/**
 * بعد تغيير شعار البث (وضع «داخل الصورة»): القنوات العاملة تُعاد حتى تُبنى أوامر FFmpeg من جديد.
 * - قناة «عند الطلب»: إيقاف فقط — المشغّل يعيد طلبها خلال ثوانٍ فتُقلع بالإعداد الجديد.
 *   (لا نعيد تشغيلها بأنفسنا: التشغيل اليدوي يتسابق مع الإقلاع التلقائي فتصير نسختان من FFmpeg.)
 * - قناة دائمة: إعادة تشغيل عادية.
 * يعمل في الخلفية: ردّ الحفظ لا ينتظره.
 */
export function applyOverlayToRunningChannels(reason = 'overlay changed') {
  (async () => {
    const { rows } = await query(
      `SELECT id, name, on_demand FROM channels WHERE status IN ('running', 'starting') AND is_active = true`
    );
    if (!rows.length) return;
    log.info({ count: rows.length, reason }, 'Re-applying stream overlay to running channels');
    for (const ch of rows) {
      try {
        if (ch.on_demand) {
          // manual:true مثل مسار «إعادة التشغيل» في اللوحة: لا إعادة تلقائية من المحرّك تتسابق مع المشغّل
          await runStreamJob('stop-channel', ch.id, { options: { manual: true } }, 90000);
        } else {
          await runStreamJob('restart-channel', ch.id);
        }
      } catch (err) {
        log.warn({ channelId: ch.id, err: err.message }, 'Overlay re-apply failed for channel');
      }
    }
  })().catch((err) => log.warn({ err: err.message }, 'Overlay re-apply failed'));
}
