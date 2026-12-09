import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

const BCRYPT_ROUNDS = env.NODE_ENV === 'test' ? 6 : 11;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function deriveAesKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const key = deriveAesKey(env.MFA_ENCRYPTION_KEY);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string): string {
  const [ivB64, tagB64, dataB64] = payload.split('.');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Malformed encrypted secret');
  }
  const key = deriveAesKey(env.MFA_ENCRYPTION_KEY);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// Base32 encoding/decoding for RFC 6238 TOTP
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(bytes = 20): string {
  const raw = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of raw) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotp(secretBase32: string, stepOffset = 0, periodSeconds = 30): string {
  const counter = Math.floor(Date.now() / 1000 / periodSeconds) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const key = decodeBase32(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotp(secretBase32: string, token: string, window = 1): boolean {
  const sanitized = token.trim();
  if (!/^\d{6}$/.test(sanitized)) return false;
  for (let offset = -window; offset <= window; offset++) {
    const expected = computeTotp(secretBase32, offset);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sanitized))) {
      return true;
    }
  }
  return false;
}

export interface SignedQrPayload {
  sessionId: string;
  organizationId: string;
  bucket: number;
  nonce: string;
  exp: number;
}

/**
 * Generates a short-lived rotating HMAC-SHA256 signed QR token bound to an organization and attendance session.
 */
export function generateSignedQrToken(
  organizationId: string,
  sessionId: string,
  sessionSecret: string,
  rotationSeconds: number,
  nowMs = Date.now(),
): { token: string; expiresAt: number; rotationSeconds: number } {
  const stepMs = Math.max(10, rotationSeconds) * 1000;
  const bucket = Math.floor(nowMs / stepMs);
  const exp = (bucket + 2) * stepMs; // valid for current window + 1 grace window to tolerate clock/scan lag
  const payload: SignedQrPayload = {
    sessionId,
    organizationId,
    bucket,
    nonce: crypto.randomBytes(6).toString('hex'),
    exp,
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', `${env.QR_SIGNING_SECRET}:${sessionSecret}`)
    .update(data)
    .digest('base64url');
  return {
    token: `${data}.${sig}`,
    expiresAt: (bucket + 1) * stepMs,
    rotationSeconds,
  };
}

export function verifySignedQrToken(
  token: string,
  expectedOrgId: string,
  sessionSecret: string,
  nowMs = Date.now(),
): { valid: boolean; payload?: SignedQrPayload; reason?: string } {
  const parts = token.trim().split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Invalid QR token format' };
  }
  const [data, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', `${env.QR_SIGNING_SECRET}:${sessionSecret}`)
    .update(data)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'QR signature verification failed' };
  }

  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SignedQrPayload;
    if (payload.organizationId !== expectedOrgId) {
      return { valid: false, reason: 'QR token does not belong to this organization' };
    }
    if (nowMs > payload.exp) {
      return { valid: false, reason: 'QR token has expired' };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false, reason: 'Malformed QR payload' };
  }
}
