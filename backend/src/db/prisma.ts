import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';
import { startEmbeddedPostgres, type EmbeddedPgHandle } from './embeddedPostgres.js';

let prismaClient: PrismaClient | null = null;
let embeddedHandle: EmbeddedPgHandle | null = null;

export async function initDatabase(): Promise<PrismaClient> {
  if (prismaClient) return prismaClient;

  let databaseUrl = env.DATABASE_URL;
  if (env.USE_EMBEDDED_POSTGRES) {
    embeddedHandle = await startEmbeddedPostgres(env.EMBEDDED_POSTGRES_DIR);
    databaseUrl = embeddedHandle.connectionUrl;
    process.env.DATABASE_URL = databaseUrl;
  }

  prismaClient = new PrismaClient({
    datasources: {
      db: { url: databaseUrl },
    },
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

  await prismaClient.$connect();
  return prismaClient;
}

export function getPrisma(): PrismaClient {
  if (!prismaClient) {
    throw new Error('Database has not been initialized. Call initDatabase() first.');
  }
  return prismaClient;
}

export async function closeDatabase(): Promise<void> {
  if (prismaClient) {
    await prismaClient.$disconnect();
    prismaClient = null;
  }
  if (embeddedHandle) {
    await embeddedHandle.stop();
    embeddedHandle = null;
  }
}
