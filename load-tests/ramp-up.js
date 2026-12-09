import { sleep } from 'k6';
import { loginAndGetHeaders, runRealisticUserFlow } from './k6-common.js';

export const options = {
  stages: [
    { duration: '1m', target: 200 },
    { duration: '2m', target: 500 },
    { duration: '2m', target: 1000 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{method:GET}': ['p(95)<500'],
    'http_req_duration{method:POST}': ['p(95)<1000'],
  },
};

export default function () {
  const headers = loginAndGetHeaders();
  runRealisticUserFlow(headers);
  sleep(1);
}
