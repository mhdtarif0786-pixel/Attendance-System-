import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

export interface EmbeddedPgHandle {
  db: PGlite;
  server: PGLiteSocketServer;
  connectionUrl: string;
  stop: () => Promise<void>;
}

let activeHandle: EmbeddedPgHandle | null = null;

function resolveMigrationPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'prisma/migrations/0001_init/migration.sql'),
    path.resolve(process.cwd(), 'backend/prisma/migrations/0001_init/migration.sql'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('Could not locate prisma/migrations/0001_init/migration.sql');
}

export async function startEmbeddedPostgres(dataDir?: string): Promise<EmbeddedPgHandle> {
  if (activeHandle) return activeHandle;

  const targetDir = dataDir && dataDir !== 'memory' ? dataDir : undefined;
  if (targetDir) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const db = targetDir ? new PGlite(targetDir) : new PGlite();
  await db.waitReady;

  const existing = await db.query<{ exists: string | null }>(
    `SELECT to_regclass('public."Organization"') AS exists;`,
  );

  if (!existing.rows[0]?.exists) {
    const migrationSql = fs.readFileSync(resolveMigrationPath(), 'utf8').replace(/^\uFEFF/, '');
    await db.exec(migrationSql);
  }

  const server = new PGLiteSocketServer({
    db,
    port: 0,
    host: '127.0.0.1',
  });
  await server.start();

  // PGLiteSocketServer exposes inspect/server address via getServerConn()
  const connStr = server.getServerConn();
  const portMatch = connStr.match(/:(\d+)/);
  const port = portMatch ? portMatch[1] : '5432';
  const connectionUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public&sslmode=disable&connection_limit=1`;

  activeHandle = {
    db,
    server,
    connectionUrl,
    stop: async () => {
      await server.stop();
      await db.close();
      activeHandle = null;
    },
  };

  return activeHandle;
}
