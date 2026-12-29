import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * `node load/failures.ts`: takes parts of the running app away while it works, and checks that nothing
 * is lost. It stops and starts the containers of the development stack, so never point it elsewhere.
 */
const ORIGIN = 'http://localhost:4000';
const API = `${ORIGIN}/api/v1`;
const MAIL = 'http://localhost:8025/api/v1';
const print = (line: string) => process.stdout.write(`${line}\n`);
const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', '--profile', 'app', ...args], { stdio: 'pipe' });

interface One {
  data: { id: string };
}
interface Many {
  data: { id: string; status: string }[];
}

const headers: Record<string, string> = {
  'content-type': 'application/json',
  origin: 'http://localhost:3100',
};
async function ask(method: string, path: string, body?: object) {
  const started = Date.now();
  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    signal: AbortSignal.timeout(30_000),
    ...(body && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    ms: Date.now() - started,
    cookies: response.headers.getSetCookie(),
    body: (text.startsWith('{') ? JSON.parse(text) : undefined) as unknown,
  };
}
async function until(what: string, seconds: number, isTrue: () => Promise<boolean>) {
  const started = Date.now();
  while (!(await isTrue().catch(() => false))) {
    if (Date.now() - started > seconds * 1000) throw new Error(`Waited too long for ${what}`);
    await delay(500);
  }
  return Math.round((Date.now() - started) / 1000);
}
function must(isTrue: boolean, what: string) {
  if (!isTrue) throw new Error(`Not true: ${what}`);
}
const ready = async () => (await fetch(`${ORIGIN}/health/ready`)).ok;

async function signIn(): Promise<string> {
  const account = { email: `failure-${randomUUID()}@example.com`, password: randomUUID() };
  await ask('POST', '/auth/sign-up/email', { ...account, name: 'Failure' });
  let link = '';
  await until('the mail', 30, async () => {
    const query = encodeURIComponent(`to:${account.email}`);
    const found = (await (await fetch(`${MAIL}/search?query=${query}`)).json()) as {
      messages: { ID: string }[];
    };
    const mail = (await (await fetch(`${MAIL}/message/${found.messages[0]!.ID}`)).json()) as {
      Text: string;
    };
    link = /https?:\/\/\S+/.exec(mail.Text)![0];
    return true;
  });
  await fetch(link, { redirect: 'manual' });
  const { cookies } = await ask('POST', '/auth/sign-in/email', account);
  headers.cookie = cookies.map((cookie) => cookie.split(';')[0]).join('; ');
  const made = await ask('POST', '/workspaces', { name: 'Failure' });
  return `/workspaces/${(made.body as One).data.id}/executions`;
}

const runs = await signIn();
async function start(count: number, delayMs: number): Promise<string[]> {
  const input = { scenario: 'ok', steps: 3, delayMs };
  const all = await Promise.all(
    Array.from({ length: count }, () => ask('POST', runs, { agentId: 'diagnostic', input })),
  );
  must(
    all.every(({ status }) => status === 201),
    'every run is accepted',
  );
  return all.map((answer) => (answer.body as One).data.id);
}
const finish = (ids: string[]) =>
  until('all runs to finish', 180, async () => {
    const page = await ask('GET', `${runs}?limit=100`);
    const states = new Map((page.body as Many).data.map(({ id, status }) => [id, status]));
    const failed = ids.filter((id) => states.get(id) === 'FAILED');
    if (failed.length) throw new Error(`${failed.length} runs failed`);
    return ids.every((id) => states.get(id) === 'COMPLETED');
  });

try {
  const backlog = await start(40, 1_000);
  await delay(3_000);
  compose('kill', 'worker');
  await delay(3_000);
  compose('up', '--detach', '--no-deps', 'worker');
  print(`ok   worker killed with 40 runs waiting: all finished ${await finish(backlog)} s later`);

  compose('stop', 'redis');
  const accepted = await start(10, 0);
  const read = await ask('GET', runs);
  must(read.status === 200, 'runs can be read without Redis');
  compose('start', 'redis');
  const waited = await finish(accepted);
  print(`ok   Redis away: 10 runs accepted, read in ${read.ms} ms, all finished ${waited} s later`);

  compose('stop', 'redis');
  // A new process has never reached Redis, which once kept its first run waiting for ever.
  compose('restart', 'api');
  await until('the API to be ready without Redis', 60, ready);
  const started = Date.now();
  const early = await start(3, 0);
  const took = Date.now() - started;
  must(took < 5_000, 'a restarted API accepts runs without Redis');
  compose('start', 'redis');
  await finish(early);
  print(`ok   API restarted without Redis: 3 runs accepted in ${took} ms, all finished`);

  compose('stop', 'postgres');
  const refused = await ask('GET', runs);
  must(refused.status >= 500 && refused.ms < 10_000, 'without a database the API fails quickly');
  must((await fetch(`${ORIGIN}/health/live`)).ok, 'the API itself stays up');
  must(!(await ready()), 'the API says that it is not ready');
  compose('start', 'postgres');
  const back = await until('the API to be ready', 60, ready);
  await finish(await start(5, 0));
  print(`ok   database away: refused in ${refused.ms} ms, ready ${back} s after its return`);
} finally {
  compose('up', '--detach', '--wait');
}
