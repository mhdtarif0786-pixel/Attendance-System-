/**
 * Local Node.js concurrency & latency benchmark script for environments where k6 is not installed.
 * Exercises authenticated GET (dashboard/history) and POST (attendance check-in duplicate guard)
 * across configurable concurrent virtual workers.
 */

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:4000';
const CONCURRENCY = Number(process.env.CONCURRENCY || 200);
const REQUESTS_PER_WORKER = Number(process.env.REQUESTS_PER_WORKER || 5);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function run() {
  console.log(
    `Starting benchmark against ${BASE_URL} with ${CONCURRENCY} concurrent workers x ${REQUESTS_PER_WORKER} iterations...`,
  );

  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      organizationSlug: 'vertex',
      email: 'employee@vertex.io',
      password: 'Password@123',
    }),
  });

  if (!loginRes.ok) {
    throw new Error(`Login failed with status ${loginRes.status}`);
  }

  const setCookie = loginRes.headers.get('set-cookie') || '';
  const cookieHeader = setCookie
    .split(/,(?=\s*[a-zA-Z0-9_]+=)/)
    .map((part) => part.split(';')[0].trim())
    .join('; ');
  const loginJson = await loginRes.json();
  const csrfToken = loginJson.csrfToken;

  const getLatencies = [];
  const postLatencies = [];
  let unexpectedErrors = 0;

  const startAll = performance.now();

  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let i = 0; i < REQUESTS_PER_WORKER; i++) {
        const t0 = performance.now();
        try {
          const dashRes = await fetch(`${BASE_URL}/api/portal/dashboard`, {
            headers: { Cookie: cookieHeader },
          });
          getLatencies.push(performance.now() - t0);
          if (!dashRes.ok) unexpectedErrors += 1;
          await dashRes.text();
        } catch {
          getLatencies.push(performance.now() - t0);
          unexpectedErrors += 1;
        }

        const t1 = performance.now();
        try {
          const checkInRes = await fetch(`${BASE_URL}/api/portal/attendance/check-in`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: cookieHeader,
              'X-CSRF-Token': csrfToken,
            },
            body: JSON.stringify({ method: 'MANUAL' }),
          });
          postLatencies.push(performance.now() - t1);
          if (checkInRes.status !== 201 && checkInRes.status !== 409) {
            unexpectedErrors += 1;
          }
          await checkInRes.text();
        } catch {
          postLatencies.push(performance.now() - t1);
          unexpectedErrors += 1;
        }
      }
    }),
  );

  const totalMs = performance.now() - startAll;
  const totalRequests = getLatencies.length + postLatencies.length;
  getLatencies.sort((a, b) => a - b);
  postLatencies.sort((a, b) => a - b);

  const report = {
    concurrency: CONCURRENCY,
    totalRequests,
    durationMs: Math.round(totalMs),
    rps: Math.round((totalRequests / (totalMs / 1000)) * 10) / 10,
    errorRatePercent: Math.round((unexpectedErrors / totalRequests) * 10000) / 100,
    getLatencyMs: {
      avg: Math.round(getLatencies.reduce((s, v) => s + v, 0) / getLatencies.length),
      p95: Math.round(percentile(getLatencies, 95)),
      p99: Math.round(percentile(getLatencies, 99)),
    },
    postLatencyMs: {
      avg: Math.round(postLatencies.reduce((s, v) => s + v, 0) / postLatencies.length),
      p95: Math.round(percentile(postLatencies, 95)),
      p99: Math.round(percentile(postLatencies, 99)),
    },
  };

  console.log(JSON.stringify(report, null, 2));
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
