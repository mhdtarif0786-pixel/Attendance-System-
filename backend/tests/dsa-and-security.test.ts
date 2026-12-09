import { describe, expect, it } from 'vitest';
import {
  DuplicateGuardSet,
  FifoQueue,
  HashIndex,
  binarySearchByKey,
  mergeSortBy,
} from '../src/infrastructure/dsa.js';
import {
  computeTotp,
  decryptSecret,
  encryptSecret,
  generateSignedQrToken,
  generateTotpSecret,
  hashPassword,
  verifyPassword,
  verifySignedQrToken,
  verifyTotp,
} from '../src/security/crypto.js';
import { validateGeofence } from '../src/security/geofence.js';
import {
  evaluateCheckInStatus,
  evaluateCheckOutMetrics,
} from '../src/services/attendancePolicyService.js';

describe('DSA Utilities & Benchmarks', () => {
  it('HashIndex performs O(1) lookup across 10,000 records', () => {
    const start = performance.now();
    const index = new HashIndex<string, number>();
    for (let i = 0; i < 10_000; i++) {
      index.set(`user-${i}@org.com`, i);
    }
    expect(index.get('user-9999@org.com')).toBe(9999);
    expect(index.has('missing@org.com')).toBe(false);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(1000);
  });

  it('DuplicateGuardSet detects duplicate IDs accurately', () => {
    const guard = new DuplicateGuardSet<string>();
    expect(guard.tryAdd('EMP-001')).toBe(true);
    expect(guard.tryAdd('EMP-002')).toBe(true);
    expect(guard.tryAdd('EMP-001')).toBe(false);
    expect(guard.getDuplicates()).toEqual(['EMP-001']);
    expect(guard.size).toBe(2);
  });

  it('FifoQueue dequeues in strict FIFO order with compaction', () => {
    const q = new FifoQueue<number>();
    for (let i = 0; i < 200; i++) q.enqueue(i);
    for (let i = 0; i < 200; i++) {
      expect(q.dequeue()).toBe(i);
    }
    expect(q.dequeue()).toBeUndefined();
    expect(q.length).toBe(0);
  });

  it('binarySearchByKey finds sorted items in O(log N)', () => {
    const sorted = Array.from({ length: 5000 }, (_, i) => ({ code: i * 2, label: `U${i}` }));
    const found = binarySearchByKey(sorted, 4096, (x) => x.code);
    expect(found?.label).toBe('U2048');
    expect(binarySearchByKey(sorted, 4097, (x) => x.code)).toBeUndefined();
  });

  it('mergeSortBy produces stable sorted order', () => {
    const input = [
      { dept: 'B', name: 'Zara' },
      { dept: 'A', name: 'Liam' },
      { dept: 'A', name: 'Ava' },
    ];
    const sorted = mergeSortBy(input, (a, b) => a.dept.localeCompare(b.dept) || a.name.localeCompare(b.name));
    expect(sorted.map((x) => x.name)).toEqual(['Ava', 'Liam', 'Zara']);
  });
});

describe('Cryptography, QR Tokens, TOTP & Geofencing', () => {
  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('StrongPass!23');
    expect(hash).not.toContain('StrongPass');
    expect(await verifyPassword('StrongPass!23', hash)).toBe(true);
    expect(await verifyPassword('WrongPass', hash)).toBe(false);
  });

  it('encrypts and decrypts MFA secrets using AES-256-GCM', () => {
    const secret = generateTotpSecret();
    const cipher = encryptSecret(secret);
    expect(cipher).not.toBe(secret);
    expect(decryptSecret(cipher)).toBe(secret);
  });

  it('generates and verifies RFC 6238 TOTP codes', () => {
    const secret = generateTotpSecret();
    const code = computeTotp(secret);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotp(secret, code)).toBe(true);
    expect(verifyTotp(secret, '000000')).toBe(false);
  });

  it('verifies rotating QR tokens and rejects expired or cross-org tokens', () => {
    const now = 1_700_000_000_000;
    const { token } = generateSignedQrToken('org-A', 'sess-1', 'secret-123', 30, now);

    const validResult = verifySignedQrToken(token, 'org-A', 'secret-123', now + 5_000);
    expect(validResult.valid).toBe(true);

    const wrongOrg = verifySignedQrToken(token, 'org-B', 'secret-123', now + 5_000);
    expect(wrongOrg.valid).toBe(false);

    const expired = verifySignedQrToken(token, 'org-A', 'secret-123', now + 90_000);
    expect(expired.valid).toBe(false);

    const tampered = verifySignedQrToken(token + 'x', 'org-A', 'secret-123', now + 5_000);
    expect(tampered.valid).toBe(false);
  });

  it('validates Haversine GPS geofence boundaries accurately', () => {
    const inside = validateGeofence({
      userLat: 37.7898,
      userLng: -122.4015,
      targetLat: 37.7897,
      targetLng: -122.4014,
      radiusMeters: 200,
    });
    expect(inside.allowed).toBe(true);

    const outside = validateGeofence({
      userLat: 37.805,
      userLng: -122.42,
      targetLat: 37.7897,
      targetLng: -122.4014,
      radiusMeters: 200,
    });
    expect(outside.allowed).toBe(false);
    expect(outside.distanceMeters).toBeGreaterThan(200);
  });

  it('evaluates late arrivals and half-day check-out metrics', () => {
    const policy = {
      workStartTime: '09:00',
      workEndTime: '17:00',
      gracePeriodMinutes: 10,
      lateThresholdMinutes: 15,
      earlyDepartureMinutes: 15,
      halfDayThresholdMinutes: 240,
      timezone: 'UTC',
    };

    const onTime = evaluateCheckInStatus(new Date('2026-12-08T09:05:00Z'), policy);
    expect(onTime.status).toBe('PRESENT');
    expect(onTime.lateMinutes).toBe(0);

    const late = evaluateCheckInStatus(new Date('2026-12-08T09:25:00Z'), policy);
    expect(late.status).toBe('LATE');
    expect(late.lateMinutes).toBe(25);

    const halfDay = evaluateCheckOutMetrics(
      new Date('2026-12-08T09:00:00Z'),
      new Date('2026-12-08T11:30:00Z'),
      'PRESENT',
      policy,
    );
    expect(halfDay.status).toBe('HALF_DAY');
    expect(halfDay.workDurationMinutes).toBe(150);
  });
});
