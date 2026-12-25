// تباعد محاولات تشغيل القناة. كان الفاصل ثابتاً (2.5ث): مصدر يردّ 403 تلقّى مئات الطلبات في الساعة.
export const DEFER_ERR = 'DEFERRED_TO_TARGET_SERVER';

export function startRetryDelayMs(attemptsMade, err) {
  if (err?.message === DEFER_ERR) return 2500; // المهمة لعامل آخر، وليست فشلاً
  return Math.min(30_000, 2500 * 2 ** Math.max(0, attemptsMade - 1));
}
