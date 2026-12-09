import { PrismaClient } from '@prisma/client';
import { startEmbeddedPostgres } from './embeddedPostgres.js';

async function main() {
  const t0 = Date.now();
  console.log('[1] Starting embedded Postgres...');
  const handle = await startEmbeddedPostgres('memory');
  console.log(`[2] Started at ${handle.connectionUrl} in ${Date.now() - t0}ms`);

  const prisma = new PrismaClient({
    datasources: { db: { url: handle.connectionUrl } },
  });
  await prisma.$connect();
  console.log('[3] Prisma connected, org count =', await prisma.organization.count());
  await prisma.$disconnect();
  await handle.stop();
  console.log('[4] Stopped cleanly');
}

main().catch((err) => {
  console.error('DB check failed:', err);
  process.exit(1);
});
