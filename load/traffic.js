import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

/*
 * The brief's baseline: 200 people, 50 runs at once, one spike. Start the app as docs/load-tests.md says,
 * then: k6 run load/traffic.js
 * The runs wait two seconds in each step, as they would for a slow model. No real model is asked.
 */
const API = __ENV.API ?? 'http://localhost:4000/api/v1';
const MAIL = __ENV.MAIL ?? 'http://localhost:8025/api/v1';
const SECONDS = Number(__ENV.SECONDS ?? 60);
const HOLD = `${SECONDS}s`;
const TENANTS = 20;
const PASSWORD = 'load-test-password';
const json = { headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3100' } };

const leaks = new Counter('answers_from_another_tenant');
const failures = new Rate('failed_requests');
const finished = new Counter('runs_finished');
const stuck = new Counter('runs_not_finished');

const arriving = (target) => ({
  ...{ executor: 'ramping-vus', startVUs: 0 },
  stages: [
    { duration: '5s', target },
    { duration: HOLD, target },
  ],
});

export const options = {
  setupTimeout: '3m',
  scenarios: {
    // People arrive within seconds, not in the same millisecond.
    people: { ...arriving(200), exec: 'browse' },
    changes: {
      ...{ executor: 'constant-arrival-rate', rate: 5, timeUnit: '1s', duration: HOLD },
      ...{ preAllocatedVUs: 20, exec: 'change' },
    },
    agents: { ...arriving(50), exec: 'run', gracefulStop: '60s', gracefulRampDown: '60s' },
    spike: {
      ...{ executor: 'ramping-vus', startTime: `${SECONDS + 15}s`, exec: 'browse', startVUs: 0 },
      stages: [
        { duration: '5s', target: 400 },
        { duration: '20s', target: 400 },
        { duration: '5s', target: 0 },
      ],
    },
  },
  thresholds: {
    'http_req_duration{kind:read,scenario:people}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<500'],
    // Measured, not promised: the brief names no figure for a spike.
    'http_req_duration{kind:read,scenario:spike}': ['p(95)>=0'],
    failed_requests: ['rate<0.005'],
    answers_from_another_tenant: ['count==0'],
    runs_not_finished: ['count==0'],
    runs_finished: ['count>0'],
  },
};

/** Real accounts, made the way people make them. */
export function setup() {
  const batch = `${Date.now()}`;
  const emails = Array.from({ length: TENANTS }, (_, i) => `load-${batch}-${i}@example.com`);
  for (const email of emails) {
    const body = JSON.stringify({ name: 'Load', email, password: PASSWORD });
    http.post(`${API}/auth/sign-up/email`, body, json);
  }
  return emails.map((email) => {
    let link;
    for (let i = 0; i < 60 && !link; i++) {
      const found = http.get(`${MAIL}/search?query=${encodeURIComponent(`to:${email}`)}`).json();
      const id = found.messages[0]?.ID;
      if (id) link = /https?:\/\/\S+/.exec(http.get(`${MAIL}/message/${id}`).json().Text)[0];
      else sleep(1);
    }
    http.get(link, { redirects: 0 });
    http.cookieJar().clear(API);
    const signIn = http.post(
      `${API}/auth/sign-in/email`,
      JSON.stringify({ email, password: PASSWORD }),
      json,
    );
    const cookie = Object.values(signIn.cookies)
      .flat()
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ');
    http.cookieJar().clear(API);
    const headers = { ...json.headers, Cookie: cookie };
    const made = http.post(`${API}/workspaces`, JSON.stringify({ name: email }), { headers });
    if (made.status !== 201) throw new Error(`No workspace: ${made.status} ${made.body}`);
    return { headers, name: email, id: made.json().data.id };
  });
}

function ask(method, path, tenant, kind, expected, body) {
  const response = http.request(method, `${API}${path}`, body && JSON.stringify(body), {
    headers: tenant.headers,
    tags: { kind, name: path.replace(/[0-9a-f-]{36}/g, '{id}') },
  });
  const isExpected = response.status === expected;
  failures.add(!isExpected);
  check(response, { 'the expected status': () => isExpected });
  return response;
}

export function browse(tenants) {
  const mine = tenants[__VU % tenants.length];
  const other = tenants[(__VU + 1) % tenants.length];
  const base = `/workspaces/${mine.id}`;
  const own = ask('GET', base, mine, 'read', 200);
  if (own.status === 200 && own.json().data.name !== mine.name) leaks.add(1);
  ask('GET', `${base}/usage?days=30`, mine, 'read', 200);
  const runs = ask('GET', `${base}/executions?limit=25`, mine, 'read', 200);
  if (runs.status === 200 && runs.json().data.some(({ input }) => input.note !== mine.id)) {
    leaks.add(1);
  }
  ask('GET', `${base}/approvals?status=PENDING&limit=100`, mine, 'read', 200);
  const foreign = ask('GET', `/workspaces/${other.id}/executions`, mine, 'read', 404);
  if (foreign.status === 200) leaks.add(1);
  sleep(1 + Math.random() * 2);
}

export function change(tenants) {
  const mine = tenants[Math.floor(Math.random() * tenants.length)];
  const body = { monthlyBudgetUsd: 10 + Math.floor(Math.random() * 90) };
  ask('PATCH', `/workspaces/${mine.id}`, mine, 'write', 200, body);
}

export function run(tenants) {
  const mine = tenants[__VU % tenants.length];
  const path = `/workspaces/${mine.id}/executions`;
  const input = { scenario: 'ok', note: mine.id, steps: 3, delayMs: 2000 };
  const started = ask('POST', path, mine, 'write', 201, { agentId: 'diagnostic', input });
  if (started.status !== 201) return sleep(1);
  const { id } = started.json().data;
  for (let i = 0; i < 50; i++) {
    sleep(1);
    const seen = ask('GET', `${path}/${id}`, mine, 'read', 200);
    if (seen.status === 200 && seen.json().data.status === 'COMPLETED') return finished.add(1);
  }
  stuck.add(1);
}
