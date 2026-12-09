import { sleep } from 'k6';
import { loginAndGetHeaders, runRealisticUserFlow } from './k6-common.js';

export const options = {
  stages: [
    { duration: '1m', target: 500 },
    { duration: '1m', target: 1000 },
    { duration: '1m', target: 1500 },
    { duration: '1m', target: 2000 },
    { duration: '1m', target: 0 },
  ],
};

export default function () {
  const headers = loginAndGetHeaders();
  runRealisticUserFlow(headers);
  sleep(0.5);
}
