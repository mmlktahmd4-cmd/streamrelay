// قائمة اللوحة الفرعية بالمفتاح — بلا تسجيل دخول (تقرؤها لوحة أخرى عبر «استيراد من رابط»).
// مفتاح غائب أو خاطئ أو لم يُنشأ بعد = 404 حتى لا يُعرف أن المسار موجود.
import { readRelayFeedToken, relayTokenMatches, renderRelayFeed } from '../services/relay-feed.service.js';

export default async function relayFeedRoutes(fastify) {
  fastify.get('/relay-feed.m3u', async (request, reply) => {
    const stored = await readRelayFeedToken();
    if (!relayTokenMatches(request.query?.key, stored)) {
      return reply.status(404).send({ error: 'Not found' });
    }
    const body = await renderRelayFeed();
    reply.header('Content-Type', 'audio/x-mpegurl; charset=utf-8');
    reply.header('Cache-Control', 'no-store');
    return body;
  });
}
