import { createChildLogger } from './utils/logger.js';
import { runMigrations } from './db/migrate.js';
import { setupQueueProcessors, closeQueue } from './services/queue.service.js';
import { recoverStreamsOnStartup } from './services/stream-recovery.service.js';
import { runStreamWatchdog } from './services/stream-watchdog.service.js';
import { heartbeatLocalServer, ensureLocalServerRecord } from './services/server.service.js';
import { getActiveStreams } from './services/stream.service.js';
import { startBandwidthMonitor } from './services/bandwidth.service.js';

const log = createChildLogger('worker');

async function main() {
  log.info('Starting StreamRelay worker...');

  await runMigrations();
  await ensureLocalServerRecord();
  await setupQueueProcessors();
  // قنوات «عند الطلب» التي ماتت مع العامل السابق: تُصفَّر وتُشغَّل لمشاهديها فوراً لا بعد دورة المراقب
  await runStreamWatchdog().catch((err) => log.warn({ err: err.message }, 'Startup watchdog failed'));
  await recoverStreamsOnStartup();
  startBandwidthMonitor();

  const beat = () => {
    heartbeatLocalServer(getActiveStreams().length).catch((err) => {
      log.warn({ err: err.message }, 'Worker heartbeat failed');
    });
  };
  beat();
  setInterval(beat, 15_000);

  log.info('Worker ready, processing jobs');

  const shutdown = async (signal) => {
    log.info({ signal }, 'Worker shutting down');
    await closeQueue();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  log.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
