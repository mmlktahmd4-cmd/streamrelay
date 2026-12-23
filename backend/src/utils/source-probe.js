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
