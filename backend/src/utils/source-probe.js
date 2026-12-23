/** هل المصدر فيلم منتهٍ (قائمة HLS فيها EXT-X-ENDLIST)؟ يُفحص قبل كل إقلاع. */
export async function sourceIsFiniteVod(url) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  };
  const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
  // يقرأ أول دفعة فقط: إن لم تبدأ بـ #EXTM3U فهو تيار (مثل video/mp2t) — يُقطع فوراً بدل انتظار جسم لا ينتهي
  const readPlaylist = async (target) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(target, { headers, redirect: 'follow', signal: controller.signal });
      if (!response.ok || !response.body) return '';
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        text += decoder.decode(value, { stream: true });
        const head = text.replace(/^\uFEFF/, '').trimStart();
        if (head.length >= 7 && !head.startsWith('#EXTM3U')) return '';
        if (bytes > MAX_PLAYLIST_BYTES) return '';
      }
      return text + decoder.decode();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };

  try {
    const text = await readPlaylist(url);
    if (!text.includes('#EXTM3U')) return false;
    if (text.includes('#EXT-X-ENDLIST')) return true;
    if (!text.includes('#EXT-X-STREAM-INF')) return false;
    const variant = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#'));
    if (!variant) return false;
    const variantText = await readPlaylist(new URL(variant, url).href);
    return variantText.includes('#EXT-X-ENDLIST');
  } catch {
    return false;
  }
}

/**
 * مصدر HLS من لوحة رئيسية يردّ 503 «جارٍ التشغيل» أول ثوانٍ لقناة «عند الطلب» متوقفة.
 * FFmpeg يفشل أمام 503 عند الفتح، فننتظر هنا: نعيد الطلب ما دام الرد 503 حتى المهلة.
 * أي رد آخر، أو مهلة/خطأ شبكة، يُنهي الانتظار فوراً (يبقى سلوك المصادر الأخرى كما كان). لا يرمي أبداً.
 */
export async function waitWhileSourceStarting(url, { timeoutMs = 20000, intervalMs = 1000, requestTimeoutMs = 3000 } = {}) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) return { status: null, waitedMs: 0 };
  const t0 = Date.now();
  let waited = false;
  for (;;) {
    const left = timeoutMs - (Date.now() - t0);
    let status = null;
    try {
      const res = await fetch(target, {
        signal: AbortSignal.timeout(Math.max(1, Math.min(requestTimeoutMs, left))),
        headers: { Accept: '*/*' },
        redirect: 'follow',
      });
      status = res.status;
      res.body?.cancel().catch(() => {});
    } catch {
      status = null;
    }
    if (status !== 503) return { status, waitedMs: waited ? Date.now() - t0 : 0 };
    waited = true;
    if (Date.now() - t0 + intervalMs >= timeoutMs) return { status, waitedMs: Date.now() - t0 };
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
