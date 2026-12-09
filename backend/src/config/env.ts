import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

// Automatically load .env from project root or backend/.env if present
for (const candidate of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../.env'),
]) {
  if (fs.existsSync(candidate) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(candidate);
    break;
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .default('postgresql://postgres:postgres@localhost:5432/smart_attendance?schema=public'),
  USE_EMBEDDED_POSTGRES: z
    .string()
    .optional()
    .transform((v) =>
      v !== undefined
        ? v === 'true'
        : process.env.NODE_ENV !== 'production' && !process.env.DATABASE_URL,
    ),
  EMBEDDED_POSTGRES_DIR: z.string().default('.pglite-data'),
  REDIS_URL: z.string().optional().default(''),
  SESSION_SECRET: z
    .string()
    .min(16)
    .default('dev-only-change-this-32-char-session-secret-key'),
  QR_SIGNING_SECRET: z
    .string()
    .min(16)
    .default('dev-only-change-this-32-char-qr-signing-secret'),
  MFA_ENCRYPTION_KEY: z
    .string()
    .min(16)
    .default('dev-only-change-this-32-char-mfa-encrypt-key'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().default('noreply@attendpulse.local'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(1500),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment configuration validation failed');
}

export const env = parsed.data;

if (env.NODE_ENV === 'production') {
  if (
    env.SESSION_SECRET.startsWith('dev-only') ||
    env.QR_SIGNING_SECRET.startsWith('dev-only') ||
    env.MFA_ENCRYPTION_KEY.startsWith('dev-only')
  ) {
    throw new Error('Production secrets must not use development defaults.');
  }
}
