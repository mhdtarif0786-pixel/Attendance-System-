import { sleep } from 'k6';
import { loginAndGetHeaders, runRealisticUserFlow } from './k6-common.js';

export const options = {
  scenarios: {
    steady_1000_vus: {
      executor: 'constant-vus',
      vus: 1000,
      duration: '5m',
    },
  },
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
