import { sleep } from 'k6';
import { loginAndGetHeaders, runRealisticUserFlow } from './k6-common.js';

export const options = {
  stages: [
    { duration: '30s', target: 100 },
    { duration: '20s', target: 1200 },
    { duration: '1m', target: 1200 },
    { duration: '20s', target: 100 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<1200'],
  },
};

export default function () {
  const headers = loginAndGetHeaders();
  runRealisticUserFlow(headers);
  sleep(0.5);
}
