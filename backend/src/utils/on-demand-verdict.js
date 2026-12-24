// حكم على قناة «عند الطلب» حالتها running في القاعدة.
// بعد إعادة تشغيل العامل تموت عمليات FFmpeg وتبقى الحالة «تعمل»: يظل المشاهد يتلقى آخر دقيقتين مكررتين،
// وطلب التشغيل لا يفعل شيئاً لأن الحالة «تعمل». لذلك تُصفَّر أولاً ثم تُشغَّل.

/** مهلة بعد بدء القناة قبل الحكم على مخرجاتها. */
export const START_GRACE_MS = 90_000;

/** @returns {'ok'|'dead'|'stalled'} */
export function onDemandVerdict({ processAlive, hlsAlive, statusAgeMs }) {
  if (!processAlive) return 'dead';
  if (!hlsAlive && statusAgeMs > START_GRACE_MS) return 'stalled';
  return 'ok';
}
