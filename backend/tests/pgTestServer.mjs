import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

async function main() {
  const db = new PGlite();
  await db.waitReady;

  const migrationPath = path.resolve(
    process.cwd(),
    'prisma/migrations/0001_init/migration.sql',
  );
  const sql = fs.readFileSync(migrationPath, 'utf8').replace(/^\uFEFF/, '');
  await db.exec(sql);

  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
  await server.start();

  const connStr = server.getServerConn();
  const portMatch = connStr.match(/:(\d+)/);
  const port = portMatch ? portMatch[1] : '5432';
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public&sslmode=disable&connection_limit=1`;

  process.stdout.write(`READY:${url}\n`);

  const shutdown = async () => {
    await server.stop();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
