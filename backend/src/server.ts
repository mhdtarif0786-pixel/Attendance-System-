import { env } from './config/env.js';
import { closeDatabase, initDatabase } from './db/prisma.js';
import { seedDemoDataIfEmpty } from './db/seed.js';
import { initCache } from './infrastructure/cache.js';
import { createApp } from './app.js';

async function bootstrap() {
  await initDatabase();
  await initCache();

  if (env.NODE_ENV !== 'test') {
    await seedDemoDataIfEmpty();
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(
      `[AttendPulse API] Listening on http://localhost:${env.PORT} (${env.NODE_ENV})`,
    );
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const shutdown = async () => {
    console.log('[AttendPulse API] Shutting down gracefully...');
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
