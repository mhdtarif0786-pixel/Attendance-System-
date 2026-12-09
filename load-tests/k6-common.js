import http from 'k6/http';
import { check } from 'k6';

export const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
export const ORG_SLUG = __ENV.ORG_SLUG || 'vertex';
export const TEST_EMAIL = __ENV.TEST_EMAIL || 'employee@vertex.io';
export const TEST_PASSWORD = __ENV.TEST_PASSWORD || 'Password@123';

export function loginAndGetHeaders() {
  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({
      organizationSlug: ORG_SLUG,
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );

  check(loginRes, {
    'login status 200': (r) => r.status === 200,
  });

  let csrfToken = '';
  try {
    csrfToken = loginRes.json('csrfToken') || '';
  } catch {
    csrfToken = '';
  }

  return {
    'Content-Type': 'application/json',
    'X-CSRF-Token': csrfToken,
  };
}

export function runRealisticUserFlow(headers) {
  const dashRes = http.get(`${BASE_URL}/api/portal/dashboard`, { headers });
  check(dashRes, { 'portal dashboard 200': (r) => r.status === 200 });

  const histRes = http.get(`${BASE_URL}/api/portal/attendance/history?page=1&pageSize=15`, {
    headers,
  });
  check(histRes, { 'history 200': (r) => r.status === 200 });

  const checkInRes = http.post(
    `${BASE_URL}/api/portal/attendance/check-in`,
    JSON.stringify({ method: 'MANUAL' }),
    { headers },
  );
  // 201 on first check-in, 409 on duplicate check-in — both mean DB + unique guard worked properly
  check(checkInRes, {
    'check-in valid (201 or 409)': (r) => r.status === 201 || r.status === 409,
  });

  const checkOutRes = http.post(
    `${BASE_URL}/api/portal/attendance/check-out`,
    JSON.stringify({}),
    { headers },
  );
  check(checkOutRes, {
    'check-out valid (200 or 409)': (r) => r.status === 200 || r.status === 409,
  });
}
