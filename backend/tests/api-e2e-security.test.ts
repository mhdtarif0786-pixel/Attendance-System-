import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// globalSetup provides DATABASE_URL pointing to an isolated PostgreSQL instance
process.env.NODE_ENV = 'test';
process.env.USE_EMBEDDED_POSTGRES = 'false';

import { createApp } from '../src/app.js';
import { closeDatabase, getPrisma, initDatabase } from '../src/db/prisma.js';
import { initCache } from '../src/infrastructure/cache.js';
import { jobQueue } from '../src/infrastructure/queue.js';
import { computeTotp } from '../src/security/crypto.js';

describe('Full-Stack API, Database, Multi-Tenancy & Security Suite', () => {
  let app: ReturnType<typeof createApp>;

  let orgAOwnerCookies: string[];
  let orgACsrf: string;
  let orgAUserCookies: string[];
  let orgAUserCsrf: string;
  let orgAUserId: string;

  let orgBOwnerCookies: string[];
  let orgBCsrf: string;

  beforeAll(async () => {
    await initDatabase();
    await initCache();
    app = createApp();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  function extractCookies(res: request.Response): string[] {
    const raw = res.headers['set-cookie'];
    if (!raw) return [];
    return Array.isArray(raw) ? raw : [raw];
  }

  it('registers Organization A (Company) and Organization B (School) with isolated owners', async () => {
    const resA = await request(app).post('/api/auth/register-organization').send({
      organizationName: 'Alpha Tech Corp',
      slug: 'alpha-tech',
      type: 'COMPANY',
      ownerFirstName: 'Alice',
      ownerLastName: 'Owner',
      ownerEmail: 'alice@alpha.test',
      ownerPassword: 'Password@123',
    });
    expect(resA.status).toBe(201);
    expect(resA.body.user.isAdminPortalAllowed).toBe(true);
    orgAOwnerCookies = extractCookies(resA);
    orgACsrf = resA.body.csrfToken;

    const resB = await request(app).post('/api/auth/register-organization').send({
      organizationName: 'Beta High School',
      slug: 'beta-high',
      type: 'SCHOOL',
      ownerFirstName: 'Bob',
      ownerLastName: 'Principal',
      ownerEmail: 'bob@beta.test',
      ownerPassword: 'Password@123',
    });
    expect(resB.status).toBe(201);
    orgBOwnerCookies = extractCookies(resB);
    orgBCsrf = resB.body.csrfToken;
  });

  it('blocks privilege escalation during self-registration', async () => {
    const evil = await request(app).post('/api/auth/register').send({
      organizationSlug: 'alpha-tech',
      firstName: 'Eve',
      lastName: 'Attacker',
      email: 'eve@alpha.test',
      password: 'Password@123',
      roleCode: 'ORG_OWNER',
    });
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('PRIVILEGE_ESCALATION_BLOCKED');

    const ok = await request(app).post('/api/auth/register').send({
      organizationSlug: 'alpha-tech',
      firstName: 'Sam',
      lastName: 'Employee',
      email: 'sam@alpha.test',
      password: 'Password@123',
      roleCode: 'EMPLOYEE',
      code: 'EMP-099',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.user.isAdminPortalAllowed).toBe(false);
    orgAUserCookies = extractCookies(ok);
    orgAUserCsrf = ok.body.csrfToken;
    orgAUserId = ok.body.user.id;

    // Verify email token flow
    if (ok.body.devVerificationToken) {
      const ver = await request(app)
        .post('/api/auth/verify-email')
        .send({ token: ok.body.devVerificationToken });
      expect(ver.status).toBe(200);
    }
  });

  it('enforces CSRF protection on cookie-authenticated mutations', async () => {
    const missingCsrf = await request(app)
      .post('/api/portal/attendance/check-in')
      .set('Cookie', orgAUserCookies)
      .send({ method: 'MANUAL' });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_INVALID');
  });

  it('blocks normal users from accessing Organization Administrator Portal endpoints', async () => {
    const dash = await request(app)
      .get('/api/admin/dashboard')
      .set('Cookie', orgAUserCookies);
    expect(dash.status).toBe(403);
    expect(dash.body.error.code).toBe('ADMIN_PORTAL_FORBIDDEN');

    const manualMark = await request(app)
      .post('/api/admin/attendance/manual')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({
        userId: orgAUserId,
        date: '2026-12-08',
        status: 'PRESENT',
        reason: 'Trying to self-approve',
      });
    expect(manualMark.status).toBe(403);
  });

  it('enforces strict multi-tenant data isolation (IDOR prevention)', async () => {
    // Org B admin tries to read or edit Org A's user
    const readCross = await request(app)
      .get(`/api/admin/users/${orgAUserId}`)
      .set('Cookie', orgBOwnerCookies);
    expect(readCross.status).toBe(404);

    const markCross = await request(app)
      .post('/api/admin/attendance/manual')
      .set('Cookie', orgBOwnerCookies)
      .set('X-CSRF-Token', orgBCsrf)
      .send({
        userId: orgAUserId,
        date: '2026-12-08',
        status: 'ABSENT',
        reason: 'Cross-tenant sabotage attempt',
      });
    expect(markCross.status).toBe(404);
  });

  it('prevents duplicate concurrent check-ins and calculates check-out duration', async () => {
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/portal/attendance/check-in')
        .set('Cookie', orgAUserCookies)
        .set('X-CSRF-Token', orgAUserCsrf)
        .send({ method: 'MANUAL' }),
      request(app)
        .post('/api/portal/attendance/check-in')
        .set('Cookie', orgAUserCookies)
        .set('X-CSRF-Token', orgAUserCsrf)
        .send({ method: 'MANUAL' }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const out = await request(app)
      .post('/api/portal/attendance/check-out')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({});
    expect(out.status).toBe(200);
    expect(out.body.record.checkOutTime).toBeTruthy();
  });

  it('validates rotating QR sessions and GPS geofences on the backend', async () => {
    // Configure GPS geofence in Org A
    await request(app)
      .patch('/api/admin/organization/settings')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .send({
        allowGpsCheckIn: true,
        geofenceLat: 37.7897,
        geofenceLng: -122.4014,
        geofenceRadiusMeters: 200,
      });

    const today = new Date().toISOString().slice(0, 10);
    const sessRes = await request(app)
      .post('/api/admin/sessions')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .send({
        title: 'All-Hands Townhall',
        sessionType: 'EVENT',
        date: today,
        qrEnabled: true,
        gpsEnabled: true,
        geofenceLat: 37.7897,
        geofenceLng: -122.4014,
        geofenceRadiusMeters: 200,
      });
    expect(sessRes.status).toBe(201);
    const sessionId = sessRes.body.session.id;

    const qrRes = await request(app)
      .get(`/api/admin/sessions/${sessionId}/qr`)
      .set('Cookie', orgAOwnerCookies);
    expect(qrRes.status).toBe(200);

    // Invalid QR rejected
    const badQr = await request(app)
      .post('/api/portal/attendance/check-in')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({ method: 'QR', qrToken: qrRes.body.token + 'tamper' });
    expect(badQr.status).toBe(400);

    // Valid QR accepted
    const goodQr = await request(app)
      .post('/api/portal/attendance/check-in')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({ method: 'QR', qrToken: qrRes.body.token });
    expect(goodQr.status).toBe(201);

    // Check-out without explicit sessionId falls back to open QR session check-in
    const qrCheckOut = await request(app)
      .post('/api/portal/attendance/check-out')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({});
    expect(qrCheckOut.status).toBe(200);
    expect(qrCheckOut.body.record.id).toBe(goodQr.body.record.id);

    // Manual ABSENT marking should not fabricate a check-in timestamp
    const absentMark = await request(app)
      .post('/api/admin/attendance/manual')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .send({
        userId: orgAUserId,
        date: '2026-12-02',
        status: 'ABSENT',
        reason: 'Unexcused absence verified',
      });
    expect(absentMark.status).toBe(201);
    expect(absentMark.body.record.checkInTime).toBeNull();

    // User submits and cancels a pending leave request
    const leaveCreate = await request(app)
      .post('/api/portal/leaves')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({
        leaveType: 'CASUAL',
        startDate: '2026-12-20',
        endDate: '2026-12-20',
        reason: 'Personal errand',
      });
    expect(leaveCreate.status).toBe(201);
    const leaveCancel = await request(app)
      .post(`/api/portal/leaves/${leaveCreate.body.leave.id}/cancel`)
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf);
    expect(leaveCancel.status).toBe(200);
    expect(leaveCancel.body.leave.status).toBe('CANCELLED');

    // Outside geofence rejected for Org A Owner checking into a new session
    const gpsSess = await request(app)
      .post('/api/admin/sessions')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .send({
        title: 'Geofenced Lab',
        sessionType: 'EVENT',
        date: today,
        gpsEnabled: true,
        geofenceLat: 37.7897,
        geofenceLng: -122.4014,
        geofenceRadiusMeters: 150,
      });

    const farGps = await request(app)
      .post('/api/portal/attendance/check-in')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({
        method: 'GPS',
        sessionId: gpsSess.body.session.id,
        latitude: 37.9,
        longitude: -122.5,
      });
    expect(farGps.status).toBe(403);
    expect(farGps.body.error.code).toBe('OUTSIDE_GEOFENCE');

    const nearGps = await request(app)
      .post('/api/portal/attendance/check-in')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({
        method: 'GPS',
        sessionId: gpsSess.body.session.id,
        latitude: 37.78975,
        longitude: -122.40142,
      });
    expect(nearGps.status).toBe(201);
  });

  it('processes bulk CSV imports via background queue and exports reports (JSON/CSV/XLSX/PDF)', async () => {
    const csvContent =
      'firstName,lastName,email,roleCode,code\nJohn,Doe,john@alpha.test,EMPLOYEE,EMP-201\nJane,Smith,jane@alpha.test,EMPLOYEE,EMP-202\nJohn,Dup,john@alpha.test,EMPLOYEE,EMP-203\n';

    const importRes = await request(app)
      .post('/api/admin/users/import')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .attach('file', Buffer.from(csvContent, 'utf8'), 'users.csv');

    expect(importRes.status).toBe(202);
    await jobQueue.waitForIdle();

    const jobRes = await request(app)
      .get(`/api/admin/users/import-jobs/${importRes.body.jobId}`)
      .set('Cookie', orgAOwnerCookies);
    expect(jobRes.status).toBe(200);
    expect(jobRes.body.job.status).toBe('COMPLETED');
    expect(jobRes.body.job.result.createdCount).toBe(2);
    expect(jobRes.body.job.result.skippedCount).toBe(1);

    // Dashboard real DB stats check
    const dash = await request(app)
      .get('/api/admin/dashboard')
      .set('Cookie', orgAOwnerCookies);
    expect(dash.status).toBe(200);
    expect(dash.body.summary.totalRegisteredUsers).toBe(4); // Owner + Sam + John + Jane

    // Report exports
    const pdfRes = await request(app)
      .get('/api/admin/reports?type=daily&format=pdf')
      .set('Cookie', orgAOwnerCookies);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    const xlsxRes = await request(app)
      .get('/api/admin/reports?type=monthly&format=xlsx')
      .set('Cookie', orgAOwnerCookies);
    expect(xlsxRes.status).toBe(200);
  });

  it('handles invitations, corrections, leave approvals, audit logs, and brute-force lockout', async () => {
    // Invite a TEACHER/MANAGER
    const inv = await request(app)
      .post('/api/admin/invitations')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .send({ email: 'mgr@alpha.test', roleCode: 'DEPT_MANAGER' });
    expect(inv.status).toBe(201);

    const acc = await request(app).post('/api/auth/invitations/accept').send({
      token: inv.body.token,
      firstName: 'Maya',
      lastName: 'Manager',
      password: 'Password@123',
    });
    expect(acc.status).toBe(200);
    expect(acc.body.user.roles).toContain('DEPT_MANAGER');

    // Submit & approve correction
    const corr = await request(app)
      .post('/api/portal/corrections')
      .set('Cookie', orgAUserCookies)
      .set('X-CSRF-Token', orgAUserCsrf)
      .send({
        targetDate: '2026-12-01',
        requestedStatus: 'PRESENT',
        reason: 'Worked remotely on urgent release',
      });
    expect(corr.status).toBe(201);

    const revCorr = await request(app)
      .post(`/api/admin/corrections/${corr.body.correction.id}/review`)
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .send({ decision: 'APPROVED', reviewNote: 'Verified with lead' });
    expect(revCorr.status).toBe(200);
    expect(revCorr.body.correction.status).toBe('APPROVED');

    // Audit log check
    const logs = await request(app)
      .get('/api/admin/audit-logs')
      .set('Cookie', orgAOwnerCookies);
    expect(logs.status).toBe(200);
    expect(logs.body.logs.length).toBeGreaterThan(0);

    // SQL injection safety check on search
    const sqli = await request(app)
      .get(`/api/admin/users?search=${encodeURIComponent("' OR '1'='1'; DROP TABLE users;--")}`)
      .set('Cookie', orgAOwnerCookies);
    expect(sqli.status).toBe(200);
    expect(sqli.body.users).toEqual([]);

    // Brute-force lockout after 5 bad passwords
    for (let i = 0; i < 5; i++) {
      await request(app).post('/api/auth/login').send({
        organizationSlug: 'alpha-tech',
        email: 'john@alpha.test',
        password: 'WrongPassword!',
      });
    }
    const locked = await request(app).post('/api/auth/login').send({
      organizationSlug: 'alpha-tech',
      email: 'john@alpha.test',
      password: 'Password@123',
    });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');

    // MFA enforcement check
    const mfaSetup = await request(app)
      .post('/api/auth/mfa/setup')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf);
    const code = computeTotp(mfaSetup.body.secret);
    await request(app)
      .post('/api/auth/mfa/enable')
      .set('Cookie', orgAOwnerCookies)
      .set('X-CSRF-Token', orgACsrf)
      .send({ code });

    const mfaLogin = await request(app).post('/api/auth/login').send({
      organizationSlug: 'alpha-tech',
      email: 'alice@alpha.test',
      password: 'Password@123',
    });
    expect(mfaLogin.status).toBe(200);
    expect(mfaLogin.body.mfaRequired).toBe(true);
    const mfaCookies = extractCookies(mfaLogin);

    const blockedBeforeMfa = await request(app)
      .get('/api/admin/dashboard')
      .set('Cookie', mfaCookies);
    expect(blockedBeforeMfa.status).toBe(403);
    expect(blockedBeforeMfa.body.error.code).toBe('MFA_REQUIRED');

    const verifyMfa = await request(app)
      .post('/api/auth/mfa/verify')
      .set('Cookie', mfaCookies)
      .set('X-CSRF-Token', mfaLogin.body.csrfToken)
      .send({ code: computeTotp(mfaSetup.body.secret) });
    expect(verifyMfa.status).toBe(200);

    const allowedAfterMfa = await request(app)
      .get('/api/admin/dashboard')
      .set('Cookie', mfaCookies);
    expect(allowedAfterMfa.status).toBe(200);

    // Password reset + session revocation check
    const forgot = await request(app).post('/api/auth/forgot-password').send({
      organizationSlug: 'alpha-tech',
      email: 'sam@alpha.test',
    });
    expect(forgot.status).toBe(200);
    const reset = await request(app).post('/api/auth/reset-password').send({
      token: forgot.body.devResetToken,
      newPassword: 'NewStrongPassword@123',
    });
    expect(reset.status).toBe(200);

    // Old session for Sam must now be revoked
    const oldSessionCheck = await request(app)
      .get('/api/portal/dashboard')
      .set('Cookie', orgAUserCookies);
    expect(oldSessionCheck.status).toBe(401);

    // Ensure getPrisma() is accessible and clean
    const totalUsersInDb = await getPrisma().user.count();
    expect(totalUsersInDb).toBeGreaterThanOrEqual(5);
  });
});
