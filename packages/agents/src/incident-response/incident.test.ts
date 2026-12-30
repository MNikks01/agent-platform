import { ToolError, type LanguageModel, type ModelRequest } from '@platform/agent-runtime';
import type { IncidentEvidence, IncidentReport } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../../evals/shared/drive.ts';
import { createIncidentAgent, speaksAgainst, weigh } from './incident.ts';
import type { Monitoring } from '../shared/monitoring.ts';
import { judge, similarIncidents, summarise, type PastIncident } from './recheck.ts';
import type { Point } from '../shared/signals.ts';

type Reply = (material: never) => unknown;
/** Answers by which step is asking, which it tells from the fields wanted. */
function scripted(replies: { queries?: Reply[]; conclusion?: Reply }) {
  const requests: ModelRequest[] = [];
  let round = 0;
  const model: LanguageModel = {
    generate(request) {
      requests.push(request);
      const isPlan = 'metrics' in (request.schema as unknown as { shape: object }).shape;
      const material = JSON.parse((request.messages[0] as { content: string }).content) as never;
      const reply = isPlan ? replies.queries?.[round++] : replies.conclusion;
      return Promise.resolve({
        text: '',
        object: reply ? reply(material) : { metrics: [], logs: [] },
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 1,
      });
    },
  };
  return { model, requests };
}

const metric = (name: string, more: object = {}) => ({
  metric: name,
  measure: 'value',
  combine: 'sum',
  where: [],
  by: [],
  ...more,
});
const logs = { where: [{ label: 'app', op: '=', value: 'shop' }], contains: '' };
const jumpAt =
  (share: number, before = 1, after = 9) =>
  ({ from, to, step }: { from: number; to: number; step: number }): Point[] =>
    Array.from({ length: Math.floor((to - from) / step) }, (_, i) => {
      const time = from + i * step;
      return [time, time < from + (to - from) * share ? before : after];
    });

type Series = Record<string, ReturnType<typeof jumpAt>>;
function fake(series: Series, overrides: Partial<Monitoring> = {}) {
  const asked: string[] = [];
  const monitoring: Monitoring = {
    connected: () => Promise.resolve({ metrics: true, logs: true }),
    metricNames: () => Promise.resolve(Object.keys(series)),
    series: ({ metric: name }, span) => {
      asked.push(name);
      return Promise.resolve({
        query: name,
        series: [{ labels: {}, points: (series[name] ?? series[`${name}_bucket`])!(span) }],
      });
    },
    logLabels: () => Promise.resolve([{ label: 'app', values: ['shop'] }]),
    logLines: (_, { from, to }) =>
      Promise.resolve({
        query: '{app="shop"}',
        lines: [{ time: (from + to) / 2, line: 'all is well' }],
      }),
    ...overrides,
  };
  return { monitoring, asked };
}
const investigate = async (
  monitoring: Monitoring,
  replies: Parameters<typeof scripted>[0],
  input: object = {},
  earlier?: unknown,
  past: PastIncident[] = [],
) => {
  const { model, requests } = scripted(replies);
  const agent = createIncidentAgent({
    monitoring,
    reports: { read: () => Promise.resolve(earlier), recent: () => Promise.resolve(past) },
  });
  const description = 'Checkout is failing for everyone';
  const { output } = await drive(agent, { description, ...input }, model);
  return { report: output as IncidentReport, requests };
};
const conclusion = (more: object) => () => ({
  summary: 'Errors rose.',
  impact: 'Checkout failed.',
  symptom: 'e1',
  causes: [],
  unknowns: [],
  followUps: [],
  ...more,
});
const cause = (supports: string[], contradicts: string[] = []) => ({
  statement: 'The queue filled up',
  supports,
  contradicts,
  recommendation: 'Add workers',
});

describe('an investigation', () => {
  it('builds the report from what it measured', async () => {
    const { monitoring } = fake({
      errors: jumpAt(0.75),
      queue: jumpAt(0.7),
      memory: jumpAt(0.7, 5, 50),
      steady: jumpAt(0.7, 3, 3),
    });
    const { report } = await investigate(monitoring, {
      queries: [
        () => ({ metrics: ['errors', 'queue'].map((name) => metric(name)), logs: [logs] }),
        () => ({ metrics: ['memory', 'steady'].map((name) => metric(name)), logs: [] }),
      ],
      conclusion: conclusion({ causes: [cause(['e2', 'e3', 'e99'])] }),
    });
    expect(report.outcome).toBe('likely_cause');
    expect(report.causes[0]).toMatchObject({
      strength: 'strong',
      doubts: [],
      supports: ['e2', 'e3'],
    });
    expect(report.evidence.map(({ title, state }) => `${title} ${state}`)).toEqual([
      'errors up',
      'queue up',
      'memory up',
      'steady normal',
    ]);
    // In order of time, not of discovery, and without what stayed normal.
    expect(report.timeline.map(({ evidence }) => evidence)).toEqual(['e2', 'e3', 'e1']);
    expect(report.timeline[0]!.text).toBe('queue rose from 1 to 9');
  });

  it('says how many changed series it left out', async () => {
    const { monitoring } = fake(
      { errors: jumpAt(0.75) },
      {
        series: (_, span) =>
          Promise.resolve({
            query: 'errors by route',
            series: Array.from({ length: 9 }, (_, route) => ({
              labels: { route: `/${route}` },
              points: jumpAt(0.75)(span),
            })),
          }),
      },
    );
    const { report } = await investigate(monitoring, {
      queries: [() => ({ metrics: [metric('errors', { by: ['route'] })], logs: [] })],
      conclusion: conclusion({}),
    });
    expect(report.evidence).toHaveLength(5);
    expect(report.unknowns).toContain('errors by route changed in 4 more places than are listed.');
  });

  it('sends back causes that only fill the form, and leaves them out if they stay', async () => {
    const { monitoring } = fake({ errors: jumpAt(0.75), queue: jumpAt(0.7) });
    const filler = { ...cause(['e2']), statement: 'Hypothesis about the root cause.' };
    const answers = [
      [filler, filler, filler],
      [{ ...cause(['e2']), statement: '...' }, cause(['e2', 'e9']), cause(['e2'])],
    ];
    let tries = 0;
    const { report, requests } = await investigate(monitoring, {
      queries: [() => ({ metrics: [metric('errors'), metric('queue')], logs: [] })],
      conclusion: () => conclusion({ causes: answers[Math.min(tries++, 1)] })(),
    });
    expect(tries).toBe(3);
    const complaint = (request: ModelRequest) => JSON.stringify(request.messages.at(-1));
    expect(complaint(requests.at(-3)!)).toContain('must be a sentence of its own');
    expect(complaint(requests.at(-2)!)).toContain('no evidence e9');
    expect(report.causes).toHaveLength(1);
    expect(report.causes[0]).toMatchObject({
      statement: 'The queue filled up',
      supports: ['e2'],
    });
  });

  it('has a cause that rests on a new version name it', async () => {
    const { monitoring: usual } = fake({ errors: jumpAt(0.75) });
    const { monitoring } = fake(
      { errors: jumpAt(0.75), shop_build_info: jumpAt(0.7) },
      {
        series: (query, span, signal) =>
          query.metric === 'errors'
            ? usual.series(query, span, signal)
            : Promise.resolve({
                query: query.metric,
                series: [
                  {
                    labels: { job: 'shop', version: '2.0.0' },
                    points: jumpAt(0.7)(span).filter(([, value]) => value > 1),
                  },
                ],
              }),
      },
    );
    const answers = ['The checkout broke', 'Version 2.0.0 broke the checkout'];
    let tries = 0;
    const { report, requests } = await investigate(monitoring, {
      queries: [() => ({ metrics: [metric('errors')], logs: [] })],
      conclusion: () =>
        conclusion({
          symptom: 'e2',
          causes: [{ ...cause(['e1', 'e2']), statement: answers[tries++] }],
        })(),
    });
    expect(tries).toBe(2);
    expect(JSON.stringify(requests.at(-2)!.messages.at(-1))).toContain('must name it');
    expect(report.causes[0]!.statement).toBe(answers[1]);
  });

  it('looks once more before it settles for a guess', async () => {
    const { monitoring } = fake({
      errors: jumpAt(0.75),
      queue: jumpAt(0.7),
      workers: jumpAt(0.7, 9, 1),
    });
    let answers = 0;
    const look = (name: string) => () => ({ metrics: [metric(name)], logs: [] });
    const stopEarly = () => ({ metrics: [], logs: [] });
    const { report, requests } = await investigate(monitoring, {
      queries: [
        () => ({ metrics: [metric('errors'), metric('queue')], logs: [] }),
        stopEarly,
        look('workers'),
      ],
      conclusion: () => conclusion({ causes: [cause(answers++ ? ['e2', 'e3'] : ['e2'])] })(),
    });
    expect(answers).toBe(2);
    expect(requests.filter((request) => JSON.stringify(request).includes('guesses'))).toHaveLength(
      1,
    );
    expect(report.outcome).toBe('likely_cause');
  });

  it('keeps its first answer when the second look finds nothing', async () => {
    const { monitoring } = fake({ errors: jumpAt(0.75), queue: jumpAt(0.7) });
    let answers = 0;
    const { report } = await investigate(monitoring, {
      queries: [() => ({ metrics: [metric('errors'), metric('queue')], logs: [] })],
      conclusion: () => {
        answers++;
        return conclusion({ causes: [cause(['e2'])] })();
      },
    });
    expect(answers).toBe(1);
    expect(report.outcome).toBe('no_clear_cause');
    expect(report.causes[0]!.doubts).toEqual(['Only one kind of evidence supports it.']);
  });

  it('asks the model for no explanation when nothing changed', async () => {
    const { monitoring } = fake({ steady: jumpAt(0.7, 3, 3) });
    const { report, requests } = await investigate(monitoring, {
      queries: [() => ({ metrics: [metric('steady')], logs: [logs] })],
    });
    expect(report).toMatchObject({ outcome: 'nothing_unusual', causes: [], timeline: [] });
    expect(requests).toHaveLength(2);
  });

  it('runs only queries about things that exist, once', async () => {
    const { monitoring, asked } = fake({
      errors: jumpAt(0.75),
      time_bucket: jumpAt(0.5, 1, 1),
    });
    const wanted = {
      metrics: [
        metric('errors'),
        metric('errors'),
        metric('invented'),
        metric('errors{} or vector(1)'),
        metric('errors', { by: ['a) or (b'] }),
        metric('errors', { measure: 'p95' }),
        metric('time', { measure: 'p95' }),
        metric('time_bucket', { measure: 'p95' }),
      ],
      logs: [
        { where: [{ label: 'secret', op: '=', value: 'x' }], contains: '' },
        { where: [{ label: 'app', op: '!=', value: 'x' }], contains: '' },
      ],
    };
    await investigate(monitoring, {
      queries: [() => wanted, () => wanted],
      conclusion: conclusion({}),
    });
    expect(asked).toEqual(['errors', 'time']);
  });

  it('stops after its rounds even if the model always wants more', async () => {
    const names = Array.from({ length: 60 }, (_, i) => `m${i}`);
    const { monitoring, asked } = fake(Object.fromEntries(names.map((n) => [n, jumpAt(0.7)])));
    const more = (from: number) => () => ({
      metrics: names.slice(from, from + 20).map((name) => metric(name)),
      logs: [],
    });
    const { report } = await investigate(monitoring, {
      queries: [more(0), more(20), more(40)],
      conclusion: conclusion({}),
    });
    expect(asked).toHaveLength(24);
    expect(report.outcome).toBe('no_clear_cause');
  });

  it('goes on without logs, and says so', async () => {
    const down = () => Promise.reject(new ToolError('SYSTEM_UNREACHABLE', 'Loki is down'));
    const { monitoring } = fake({ errors: jumpAt(0.75) }, { logLabels: down });
    const { report } = await investigate(monitoring, {
      queries: [() => ({ metrics: [metric('errors')], logs: [logs] })],
      conclusion: conclusion({}),
    });
    expect(report.unknowns).toContain('Logs could not be read: Loki is down.');
    expect(report.evidence).toHaveLength(1);
  });

  it('keeps what it found when a later query fails', async () => {
    const { monitoring } = fake({ errors: jumpAt(0.75), queue: jumpAt(0.7) });
    const failing: Monitoring = {
      ...monitoring,
      series: (query, span, context) =>
        query.metric === 'queue'
          ? Promise.reject(new ToolError('SYSTEM_FAILED', 'Prometheus answered with status 503'))
          : monitoring.series(query, span, context),
    };
    const { report } = await investigate(failing, {
      queries: [() => ({ metrics: [metric('errors'), metric('queue')], logs: [] })],
      conclusion: conclusion({}),
    });
    expect(report.evidence.map(({ title }) => title)).toEqual(['errors']);
    expect(report.unknowns).toContain(
      'queue could not be read: Prometheus answered with status 503.',
    );
  });

  it('fails when nothing can be read at all', async () => {
    const down = () => Promise.reject(new ToolError('X', 'It is down'));
    const { monitoring } = fake({}, { metricNames: down, logLabels: down });
    await expect(investigate(monitoring, {})).rejects.toMatchObject({ code: 'NOTHING_READABLE' });
    const none = fake({}, { connected: () => Promise.resolve({ metrics: false, logs: false }) });
    await expect(investigate(none.monitoring, {})).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
  });

  it('gives the model log lines without their secrets', async () => {
    const line = 'ERROR login failed for jane@example.com password=hunter22';
    const { monitoring } = fake(
      { errors: jumpAt(0.75) },
      {
        logLines: (_, { from, to }) =>
          Promise.resolve({ query: 'q', lines: [{ time: (from + to) / 2, line }] }),
      },
    );
    // Only lines that appear in the incident count, so the time before has none.
    const start = Date.now() / 1000 - 3_600;
    const { logLines } = monitoring;
    monitoring.logLines = (query, span, context) =>
      span.from < start - 5
        ? Promise.resolve({ query: 'q', lines: [] })
        : logLines(query, span, context);
    const { report, requests } = await investigate(monitoring, {
      queries: [() => ({ metrics: [], logs: [logs] })],
      conclusion: conclusion({}),
    });
    expect(report.evidence[0]).toMatchObject({ kind: 'log', state: 'new' });
    expect(JSON.stringify([report, requests])).not.toMatch(/hunter22|jane@/);
  });

  it('examines the time that was asked for', () => {
    const agent = createIncidentAgent();
    const windowOf = (input: object) => {
      const parsed = agent.input.parse({ description: 'It is broken', ...input });
      return (agent.start(parsed).state as { window: { from: number; to: number } }).window;
    };
    const past = windowOf({ startedAt: '2026-01-01T10:00:00+02:00', minutes: 30 });
    expect(new Date(past.from * 1000).toISOString()).toBe('2026-01-01T08:00:00.000Z');
    expect(past.to - past.from).toBe(1_800);
    // It began just now: there must still be enough to look at.
    const recent = windowOf({ startedAt: new Date(Date.now() - 60_000).toISOString() });
    expect(recent.to - recent.from).toBe(600);
    expect(() => windowOf({ startedAt: '2999-01-01T00:00:00Z' })).toThrow('past');
  });
});

describe('how strong a cause is', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString();
  const item = (id: string, minute: number | null, more: Partial<IncidentEvidence> = {}) =>
    ({
      id,
      source: 'metrics',
      kind: 'metric',
      title: id,
      query: id,
      state: 'up',
      at: minute === null ? null : at(minute),
      until: null,
      before: 1,
      during: 9,
      points: [],
      sample: null,
      ...more,
    }) satisfies IncidentEvidence;
  const started = (labels: Record<string, string>): Partial<IncidentEvidence> => ({
    kind: 'change',
    state: 'new',
    repeat: { query: {}, labels },
  });
  const measured = (measure: string) => ({ repeat: { query: { measure }, labels: {} } });
  const evidence = [
    item('symptom', 20),
    item('early', 18),
    item('early2', 19),
    item('late', 40),
    item('late2', 41),
    item('same', 18, { query: 'early' }),
    item('calm', null, { state: 'normal' }),
    item('release', 40, { source: 'metrics', kind: 'change', state: 'new' }),
    item('v2', 15, started({ job: 'shop', version: '2.0.0' })),
    item('v2 again', 15, started({ version: '2.0.0' })),
    item('restart', 15, started({ job: 'shop', instance: 'shop-1' })),
    item('restart of mail', 15, started({ job: 'mail' })),
    item('lone restart', 10, started({ job: 'shop' })),
    item('rate', 23, measured('rate')),
    item('p95', 24, measured('p95')),
    item('gauge', 23, measured('value')),
    item('gauge2', 24, measured('value')),
    item('slow', 27, measured('rate')),
    item('slow2', 28, measured('p95')),
  ];
  const judge = (supports: string[], contradicts: string[] = [], symptom = 'symptom') =>
    weigh({ supports, contradicts }, evidence, symptom, 30);

  it('is strong with two kinds of evidence that began before the symptom', () => {
    expect(judge(['early', 'early2'])).toEqual({ strength: 'strong', doubts: [] });
  });
  it.each([
    ['a release', ['v2', 'restart', 'early']],
    ['a restart without a release', ['lone restart', 'early']],
    ['a restart of something that was not released', ['restart of mail', 'early']],
  ])('is strong for %s', (_, supports) => {
    expect(judge(supports)).toEqual({ strength: 'strong', doubts: [] });
  });
  it.each([
    ['nothing changed', judge(['calm', 'symptom']), /Nothing that changed/],
    ['one kind of evidence', judge(['early', 'same']), /Only one kind/],
    ['evidence against it', judge(['early', 'early2'], ['calm']), /speaks against/],
    ['it began later', judge(['late', 'late2']), /after the symptom/],
    ['an unknown symptom', judge(['early', 'early2'], [], 'nope'), /not clear/],
    [
      'a later release has early company',
      judge(['release', 'early', 'early2']),
      /after the symptom/,
    ],
    ['one release was seen twice', judge(['v2', 'v2 again']), /Only one kind/],
    ['a release explains the restart', judge(['restart', 'early']), /explains the restart/],
    ['a gauge moved minutes later', judge(['gauge', 'gauge2']), /after the symptom/],
    ['an average moved much later', judge(['slow', 'slow2']), /after the symptom/],
  ])('is weak when %s', (_, verdict, reason) => {
    expect(verdict.strength).toBe('weak');
    expect(verdict.doubts.join()).toMatch(reason);
  });
  it('allows for averages, which show a change minutes after a log line does', () => {
    expect(judge(['rate', 'p95'])).toEqual({ strength: 'strong', doubts: [] });
  });
  it('counts only what was there in time as evidence against a cause', () => {
    const against = (ids: string[], symptom = 'symptom') =>
      speaksAgainst(ids, evidence, symptom, 30);
    expect(against(['release', 'late', 'calm', 'early'])).toEqual(['calm', 'early']);
    // Without a beginning to compare with, everything counts.
    expect(against(['release'], 'calm')).toEqual(['release']);
  });
});

describe('what monitoring can hide', () => {
  const climbs = ({ from, to, step }: { from: number; to: number; step: number }): Point[] =>
    Array.from({ length: Math.floor((to - from) / step) }, (_, i) => [from + i * step, 100 + i]);
  /** The same values, but nothing after `share` of the time. */
  const until = (share: number, series: typeof climbs) => (span: Parameters<typeof climbs>[0]) =>
    series(span).filter(([time]) => time < span.from + (span.to - span.from) * share);
  const ask = (...names: string[]) => ({
    queries: [() => ({ metrics: names.map((name) => metric(name)), logs: [] })],
    conclusion: conclusion({}),
  });

  it('reports memory that climbs slowly, but not a counter, which always rises', async () => {
    const { monitoring } = fake({ memory: climbs, requests_total: climbs });
    const { report } = await investigate(monitoring, ask('memory', 'requests_total'));
    expect(report.evidence.map(({ title, state }) => `${title} ${state}`)).toEqual([
      'memory climbing',
      'requests_total normal',
    ]);
    expect(report.timeline[0]!.text).toContain('climbed steadily');
  });

  it('says that monitoring stopped, and does not call its silence an outage', async () => {
    const steady = until(0.8, jumpAt(1));
    const { monitoring } = fake({ errors: steady, queue: steady });
    const { report, requests } = await investigate(monitoring, ask('errors', 'queue'));
    expect(report.outcome).toBe('nothing_unusual');
    expect(report.summary).toContain('Measurements stop before the end');
    expect(report.unknowns.join()).toMatch(/newest measurement is from .* 2[45] minutes before/);
    expect(report.evidence).toEqual([]);
    // Nothing was found, so the model was only asked what to look at.
    expect(requests.length).toBeLessThanOrEqual(3);
  });

  it('still reports one series that stops while others go on', async () => {
    const { monitoring } = fake({ errors: until(0.8, jumpAt(1)), queue: jumpAt(1) });
    const { report } = await investigate(monitoring, ask('errors', 'queue'));
    expect(report.evidence.map(({ title, state }) => `${title} ${state}`)).toContain('errors gone');
    expect(report.unknowns.join()).not.toContain('newest measurement');
  });
});

describe('kinds of incidents', () => {
  type Item = { id: string; what: string };
  /** Asks for every metric, then names a cause by the metrics that speak for and against it. */
  const examine = (
    series: Series,
    symptom: string,
    supports: string[],
    contradicts: string[] = [],
  ) => {
    const { monitoring } = fake(series);
    return investigate(monitoring, {
      queries: [() => ({ metrics: Object.keys(series).map((name) => metric(name)), logs: [] })],
      conclusion: ({ evidence }: { evidence: Item[] }) => {
        const idsOf = (names: string[]) =>
          names.map((name) => evidence.find(({ what }) => what.includes(name))?.id ?? 'missing');
        return conclusion({
          symptom: idsOf([symptom])[0],
          causes: [cause(idsOf(supports), idsOf(contradicts))],
        })();
      },
    });
  };

  it.each([
    [
      'a blocked event loop',
      { eventloop_lag: jumpAt(0.4), cpu: jumpAt(0.4), latency: jumpAt(0.5) },
      'latency',
      ['eventloop_lag', 'cpu'],
    ],
    [
      'a queue that nobody empties',
      { consumers: jumpAt(0.3, 8, 1), queue_depth: jumpAt(0.4, 5, 900), delay: jumpAt(0.5) },
      'delay',
      ['consumers', 'queue_depth'],
    ],
    [
      'a slow network',
      { round_trip: jumpAt(0.4), retransmits: jumpAt(0.4), latency: jumpAt(0.45), cpu: jumpAt(1) },
      'latency',
      ['round_trip', 'retransmits'],
    ],
  ])('finds %s', async (_, series, symptom, supports) => {
    const { report } = await examine(series, symptom, supports);
    expect(report.outcome).toBe('likely_cause');
    expect(report.causes[0]!.strength).toBe('strong');
    expect(report.timeline.at(-1)!.text).toContain(symptom);
  });

  it('names the database query that became slow', async () => {
    const name = 'pg_stat_statements_seconds_total';
    const { monitoring } = fake(
      { [name]: jumpAt(1) },
      {
        series: (_, span) =>
          Promise.resolve({
            query: name,
            series: [
              { labels: { queryid: '4410' }, points: jumpAt(1)(span) },
              { labels: { queryid: '7133' }, points: jumpAt(0.4)(span) },
            ],
          }),
      },
    );
    const { report, requests } = await investigate(monitoring, {
      queries: [
        () => ({
          metrics: [metric(name, { by: ['queryid'] })],
          logs: [],
        }),
      ],
      conclusion: conclusion({ causes: [cause(['e1'])] }),
    });
    expect(report.evidence.map(({ title }) => title).join()).toContain('7133');
    expect(report.evidence.map(({ title }) => title).join()).not.toContain('4410');
    expect(requests[0]!.system).toContain('queryid');
  });

  it('shows in which order a failure spread, and does not blame what failed last', async () => {
    const series = {
      database_errors: jumpAt(0.3),
      orders_errors: jumpAt(0.45),
      shop_errors: jumpAt(0.6),
      mail_errors: jumpAt(0.9),
      mail_queue: jumpAt(0.9),
    };
    const { report } = await examine(series, 'shop_errors', ['database_errors', 'orders_errors']);
    expect(report.timeline.map(({ text }) => text.split(' ')[0])).toEqual(Object.keys(series));
    expect(report.causes[0]!.strength).toBe('strong');
    const last = await examine(series, 'shop_errors', ['mail_errors', 'mail_queue']);
    expect(last.report.causes[0]!.strength).toBe('weak');
  });

  it('is not sure when measurements contradict each other, and shows both', async () => {
    const { report } = await examine(
      {
        client_errors: jumpAt(0.5),
        retries: jumpAt(0.5),
        server_errors: jumpAt(1),
        slow: jumpAt(0.5),
      },
      'slow',
      ['client_errors', 'retries'],
      ['server_errors'],
    );
    expect(report.outcome).toBe('no_clear_cause');
    expect(report.causes[0]!.doubts.join()).toContain('speaks against');
    expect(report.evidence.map(({ title, state }) => `${title} ${state}`)).toEqual(
      expect.arrayContaining(['client_errors up', 'server_errors normal']),
    );
  });

  it('lists each restart of a process that keeps restarting', async () => {
    const restarting: Series[string] = ({ from, to, step }) => {
      const middle = (from + to) / 2;
      return jumpAt(1)({ from, to, step }).map(([time]) => [
        time,
        time < middle ? from - 9_000 : middle + Math.floor((time - middle) / 600) * 600,
      ]);
    };
    const { monitoring } = fake({ process_start_time_seconds: restarting });
    const { report } = await investigate(monitoring, { conclusion: conclusion({}) });
    const restarts = report.timeline.filter(({ text }) => text.includes('Restart'));
    expect(restarts).toHaveLength(3);
    expect(new Set(restarts.map(({ at }) => at)).size).toBe(3);
  });
});

describe('checking whether it is over', () => {
  const earlierRun = '019b0000-0000-7000-8000-000000000001';
  const now = () => Math.floor(Date.now() / 1000);
  /** The incident lasted from two hours to one hour ago. */
  const first = async () => {
    const { monitoring } = fake({ errors: jumpAt(0.5), queue: jumpAt(0.4) });
    const { report } = await investigate(
      monitoring,
      {
        queries: [() => ({ metrics: ['errors', 'queue'].map((name) => metric(name)), logs: [] })],
        conclusion: conclusion({}),
      },
      { startedAt: new Date((now() - 7_200) * 1000).toISOString() },
    );
    return report;
  };
  /** Steady at `value`, up to `until` seconds before the end of the window. */
  const steady =
    (value: number, until = 0) =>
    ({ from, to, step }: { from: number; to: number; step: number }): Point[] =>
      Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i): Point => {
        const time = from + i * step;
        return [time, time < now() - 3_600 ? 1 : value];
      }).filter(([time]) => time <= now() - until);
  const recheck = async (series: Series) =>
    investigate(fake(series).monitoring, {}, { earlierRun }, await first());

  it('says that it recovered when every measurement is back, without asking a model', async () => {
    const { report, requests } = await recheck({ errors: steady(1), queue: steady(1.1) });
    expect(requests).toHaveLength(0);
    expect(report.outcome).toBe('recovered');
    expect(report.summary).toContain('All 2 changes');
    expect(report.check).toMatchObject({
      of: earlierRun,
      signals: [
        { title: 'errors', was: 'errors rose from 1 to 9', verdict: 'back' },
        { title: 'queue', verdict: 'back' },
      ],
    });
  });

  it('does not call it over while one change is left, or while measurements are missing', async () => {
    const still = await recheck({ errors: steady(1), queue: steady(9) });
    expect(still.report.outcome).toBe('not_recovered');
    expect(still.report.check!.signals[1]!.text).toContain('That is not back to normal');
    // The newest value looks fine, but it is ten minutes old.
    const stale = await recheck({ errors: steady(1), queue: steady(1, 600) });
    expect(stale.report.outcome).toBe('unclear');
    expect(stale.report.check!.signals[1]).toMatchObject({
      verdict: 'unknown',
      text: 'There are no fresh measurements.',
    });
  });

  it('takes a slow climb as over only when it came down and stays down', () => {
    const fresh = { from: 1_000, to: 1_900, step: 15 };
    const points = (value: (index: number) => number): Point[] =>
      Array.from({ length: 61 }, (_, i) => [1_000 + i * 15, value(i)]);
    const verdict = (value: (index: number) => number) =>
      judge(
        { kind: 'metric', state: 'climbing', before: 100, during: 400 },
        { points: points(value) },
        fresh,
        3_600,
      ).verdict;
    expect(verdict(() => 110)).toBe('back');
    expect(verdict(() => 420)).toBe('still');
    expect(verdict((i) => 100 + 2 * i)).toBe('still');
  });

  it('says so when a report cannot be checked again', async () => {
    const report = await first();
    const old = {
      ...report,
      evidence: report.evidence.map(({ repeat: _, ...item }) => item),
    };
    const { monitoring } = fake({});
    await expect(investigate(monitoring, {}, { earlierRun }, old)).rejects.toThrow('no change');
    await expect(investigate(monitoring, {}, { earlierRun }, 'text')).rejects.toThrow('no report');
  });

  it('judges alerts and log lines, and wants a metric before it says recovered', () => {
    const fresh = { from: 1_000, to: 1_900, step: 15 };
    const verdict = (item: object, points: Point[]) =>
      judge(
        { kind: 'log', state: 'up', before: 40, during: 400, ...item },
        { points },
        fresh,
        3_600,
      ).verdict;
    expect(verdict({ kind: 'alert' }, [[1_890, 1]])).toBe('still');
    expect(verdict({ kind: 'alert' }, [])).toBe('back');
    // 40 lines in the hour before are 10 in a quarter of an hour.
    expect(verdict({}, [[1_900, 12]])).toBe('back');
    expect(verdict({}, [[1_900, 80]])).toBe('still');
    expect(verdict({ state: 'gone' }, [[1_900, 0]])).toBe('unknown');
    const quiet = { title: '', was: '', text: '', verdict: 'back' as const };
    expect(summarise([quiet], [{ kind: 'log' }], 15).outcome).toBe('unclear');
    expect(summarise([quiet], [{ kind: 'metric' }], 15).outcome).toBe('recovered');
  });
});

describe('incidents seen before', () => {
  const past = (id: number, signals: string[], more: object = {}): PastIncident => ({
    executionId: `019b0000-0000-7000-8000-00000000000${id}`,
    description: `Incident ${id}`,
    from: '2026-01-01T10:00:00.000Z',
    to: '2026-01-01T11:00:00.000Z',
    signals,
    cause: null,
    ...more,
  });

  it('are pointed out when mostly the same things changed', async () => {
    const { monitoring } = fake({ errors: jumpAt(0.75), queue: jumpAt(0.7) });
    const { report } = await investigate(
      monitoring,
      {
        queries: [() => ({ metrics: ['errors', 'queue'].map((name) => metric(name)), logs: [] })],
        conclusion: conclusion({}),
      },
      {},
      undefined,
      [past(1, ['errors', 'queue', 'cpu'], { cause: 'Too few workers' }), past(2, ['disk'])],
    );
    expect(report.earlier).toEqual([
      {
        executionId: past(1, []).executionId,
        at: '2026-01-01T10:00:00.000Z',
        description: 'Incident 1',
        shared: ['errors', 'queue'],
        cause: 'Too few workers',
      },
    ]);
  });

  it('are not claimed from one sign, unchanged things, a release, or the same time', () => {
    const item = (title: string, more: object = {}) => ({
      title,
      kind: 'metric' as const,
      state: 'up' as const,
      ...more,
    });
    const now = [
      item('errors'),
      item('queue'),
      item('calm', { state: 'normal' }),
      item('Release 2', { kind: 'change' }),
    ];
    const window = { from: Date.parse('2026-01-01T12:00:00Z') / 1000 };
    const found = (...incidents: PastIncident[]) =>
      similarIncidents(now, window, incidents).map(({ description }) => description);
    expect(found(past(1, ['errors']))).toEqual([]);
    expect(found(past(1, ['errors', 'calm', 'Release 2']))).toEqual([]);
    const same = ['errors', 'queue'];
    expect(found(past(1, same, { to: '2026-01-01T12:30:00.000Z' }))).toEqual([]);
    expect(found(past(1, same), past(2, same), past(3, same), past(4, same))).toHaveLength(3);
  });
});
