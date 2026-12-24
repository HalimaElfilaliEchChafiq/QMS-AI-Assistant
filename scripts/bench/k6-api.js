// Load test of the two API routes a user waits on (CLAUDE.md B.4 Q4):
// POST /api/search (hybrid search + reranker) and POST /api/chat (search,
// abstention, local model; full answer, not streamed). Run through
// scripts/bench.sh or scripts/bench.ps1, which start the grafana/k6 image.
//
// The local model answers one request at a time on one GPU, so the chat
// scenarios use 1, 2 and 4 concurrent users: the queueing delay at 2 and 4 is
// what a small team would see. Chat sessions it creates are titled
// "Load test: ..." and deleted in teardown().
import http from 'k6/http';
import encoding from 'k6/encoding';
import { check } from 'k6';

const APP = __ENV.APP_URL || 'http://host.docker.internal:3101';
const SUPABASE = __ENV.SUPABASE_URL || 'http://host.docker.internal:54321';
// The browser-facing Supabase URL decides the session cookie's name.
const COOKIE_HOST = __ENV.COOKIE_HOST || '127.0.0.1';
const ANON_KEY = __ENV.SUPABASE_ANON_KEY;
const SERVICE_KEY = __ENV.SUPABASE_SERVICE_ROLE_KEY;
const EMAIL = __ENV.BENCH_EMAIL || 'tomas.reyes@atlas-components.example';
const PASSWORD = __ENV.DEMO_PASSWORD || 'QualityPilot-demo-2026';
const PREFIX = 'Load test:';
// @supabase/ssr splits cookies longer than this into name.0, name.1, ...
const COOKIE_CHUNK = 3180;

const QUESTIONS = [
  'What does our procedure require for measurement-system analysis?',
  'How often are torque wrenches calibrated?',
  'Who approves a deviation from the control plan?',
  'What is the reaction plan when a bore diameter is out of tolerance?',
  'How are internal audit findings closed?',
  'What must a supplier submit for production part approval?',
  'How long are quality records kept?',
  'When is an 8D report required for a customer complaint?',
];

// Search first, then chat at 1, 2 and 4 concurrent users, one after the other.
const CHAT_LEVELS = [1, 2, 4];
const SEARCH_SECONDS = 60;
const CHAT_SECONDS = 90;
const GAP_SECONDS = 10;
const scenarios = {
  search: { executor: 'constant-vus', exec: 'search', vus: 5, duration: `${SEARCH_SECONDS}s` },
};
const thresholds = {
  'http_req_failed{scenario:search}': ['rate<0.01'],
  'http_req_duration{scenario:search}': ['p(95)<60000'],
};
let start = SEARCH_SECONDS + GAP_SECONDS;
for (const vus of CHAT_LEVELS) {
  scenarios[`chat_${vus}`] = {
    executor: 'constant-vus', exec: 'chat', vus, duration: `${CHAT_SECONDS}s`,
    startTime: `${start}s`, gracefulStop: '60s',
  };
  // Referencing a sub-metric makes k6 report its percentiles.
  thresholds[`http_req_failed{scenario:chat_${vus}}`] = ['rate<0.01'];
  thresholds[`http_req_duration{scenario:chat_${vus}}`] = ['p(95)<300000'];
  start += CHAT_SECONDS + 60 + GAP_SECONDS;
}

export const options = {
  scenarios,
  thresholds,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
};

export function setup() {
  const res = http.post(`${SUPABASE}/auth/v1/token?grant_type=password`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    { headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' } });
  if (res.status !== 200) throw new Error(`Sign-in failed: HTTP ${res.status}`);
  const session = res.json();
  const value = `base64-${encoding.b64encode(JSON.stringify(session), 'rawurl')}`;
  const name = `sb-${COOKIE_HOST.split('.')[0]}-auth-token`;
  const parts = [];
  if (value.length <= COOKIE_CHUNK) parts.push(`${name}=${value}`);
  else for (let i = 0; i * COOKIE_CHUNK < value.length; i++)
    parts.push(`${name}.${i}=${value.slice(i * COOKIE_CHUNK, (i + 1) * COOKIE_CHUNK)}`);
  return { cookie: parts.join('; '), userId: session.user.id };
}

function post(path, body, cookie, tags) {
  return http.post(`${APP}${path}`, JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    tags, timeout: '300s',
  });
}

export function search(data) {
  const q = QUESTIONS[(__VU + __ITER) % QUESTIONS.length];
  const res = post('/api/search', { query: q, options: { limit: 5 } }, data.cookie, { route: 'search' });
  check(res, { 'search 200': (r) => r.status === 200 });
}

export function chat(data) {
  const q = QUESTIONS[(__VU + __ITER) % QUESTIONS.length];
  const res = post('/api/chat', { message: `${PREFIX} ${q}` }, data.cookie, { route: 'chat' });
  check(res, { 'chat 200': (r) => r.status === 200 });
}

export function teardown(data) {
  // Remove the sessions this run created (service role, local stack only).
  http.del(
    `${SUPABASE}/rest/v1/chat_sessions?user_id=eq.${data.userId}&title=like.${encodeURIComponent(PREFIX)}*`,
    null,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
  );
}

export function handleSummary(data) {
  return { '/out/k6-summary.json': JSON.stringify(data, null, 2) };
}
