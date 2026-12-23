// جدول مباريات اليوم — لأي مستخدم مسجّل (والمشاهد منهم)
import * as matches from '../services/matches.service.js';

export default async function matchRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/today', async () => matches.today());

  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params;
    if (!/^\d{1,12}$/.test(String(id))) return reply.status(404).send({ error: 'Not found' });
    const match = await matches.detail(id);
    if (!match) return reply.status(404).send({ error: 'المباراة غير موجودة في جدول اليوم' });
    return match;
  });
}
