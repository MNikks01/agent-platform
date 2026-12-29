import { describe, expect, it } from 'vitest';
import { compare, logPatterns, restarts, thin, withoutSecrets, type Point } from './signals.ts';

const window = { from: 600, to: 1_200, step: 10 };
const series = (value: (time: number) => number | undefined): Point[] =>
  Array.from({ length: 121 }, (_, i) => i * 10).flatMap((time) => {
    const now = value(time);
    return now === undefined ? [] : [[time, now] as Point];
  });
const noisy = (time: number) => 100 + 5 * Math.sin(time);

describe('comparing a series with its past', () => {
  it('ignores noise, one odd point, and steps too small to matter', () => {
    expect(compare(series(noisy), window).state).toBe('normal');
    expect(
      compare(
        series((t) => (t === 800 ? 900 : noisy(t))),
        window,
      ).state,
    ).toBe('normal');
    expect(
      compare(
        series((t) => (t >= 700 ? 1.01 : 1)),
        window,
      ).state,
    ).toBe('normal');
  });

  it('says when a change began and ended', () => {
    expect(
      compare(
        series((t) => (t >= 700 && t < 900 ? 300 : noisy(t))),
        window,
      ),
    ).toMatchObject({
      state: 'up',
      at: 700,
      until: 900,
      during: 300,
    });
    expect(
      compare(
        series((t) => (t >= 700 ? 0 : 1)),
        window,
      ),
    ).toMatchObject({
      state: 'down',
      at: 700,
      until: null,
      before: 1,
      during: 0,
    });
  });

  it('notices a slow climb that began before, but not one that only goes up and down', () => {
    const leak = series((t) => 100 + t / 4 + 5 * Math.sin(t));
    expect(compare(leak, window)).toMatchObject({ state: 'climbing', at: 0 });
    expect(compare(leak, window).during).toBeGreaterThan(350);
    const wave = series((t) => 100 + 50 * Math.sin(t / 100));
    expect(compare(wave, window).state).toBe('normal');
    // Two percent in all this time is not worth a word.
    expect(
      compare(
        series((t) => 1_000 + t / 60),
        window,
      ).state,
    ).toBe('normal');
  });

  it('is not misled by an old spike in the time before', () => {
    const points = series((t) => (t === 300 ? 100_000 : t >= 700 ? 300 : noisy(t)));
    expect(compare(points, window)).toMatchObject({ state: 'up', at: 700 });
  });

  it('sees series that appear and disappear', () => {
    expect(
      compare(
        series((t) => (t >= 700 ? 4 : undefined)),
        window,
      ),
    ).toMatchObject({
      state: 'new',
      at: 700,
      until: null,
      before: null,
      during: 4,
    });
    expect(
      compare(
        series((t) => (t < 700 ? 4 : undefined)),
        window,
      ),
    ).toMatchObject({
      state: 'gone',
      at: 700,
    });
  });

  it('claims nothing about too little data', () => {
    expect(compare([], window)).toMatchObject({ state: 'normal', before: null, during: null });
    expect(compare([[700, 5]], window).state).toBe('normal');
  });
});

it('finds restarts, and only in the incident', () => {
  const points: Point[] = [
    [500, 10],
    [590, 580],
    [700, 580],
    [710, 705],
    [720, 705],
  ];
  expect(restarts(points, 600)).toEqual([710]);
});

it('thins a series and keeps its ends', () => {
  const thinned = thin(series(noisy), 10);
  expect(thinned).toHaveLength(10);
  expect([thinned[0]![0], thinned.at(-1)![0]]).toEqual([0, 1_200]);
});

describe('log lines', () => {
  it('are grouped when only numbers and ids differ', () => {
    const lines = [
      { time: 100, line: 'GET /a/1 200 12ms' },
      { time: 700, line: 'GET /a/2 200 9ms' },
      { time: 720, line: '2026-01-01T00:00:00Z job 7f3c9a1b22 failed for 10.0.0.1:80' },
      { time: 710, line: '2026-01-02T00:00:00Z job 81aa33bc09 failed for 10.0.0.2:81' },
      { time: 705, line: '{"level":"error","msg":"boom 5","trace":"x1"}' },
      { time: 706, line: '{"level":"error","msg":"boom 6","trace":"x2"}' },
    ];
    const found = logPatterns(lines, window).map(({ pattern, before, during, firstSeen }) => ({
      pattern,
      before,
      during,
      firstSeen,
    }));
    expect(found).toEqual([
      { pattern: 'GET /a/<n> <n> <n>ms', before: 1, during: 1, firstSeen: 700 },
      { pattern: 'error boom <n>', before: 0, during: 2, firstSeen: 705 },
      { pattern: '<time> job <id> failed for <address>', before: 0, during: 2, firstSeen: 710 },
    ]);
  });

  it('do not slow it down when they are built to', () => {
    const line = 'a.'.repeat(500_000);
    const started = Date.now();
    logPatterns(
      Array.from({ length: 50 }, () => ({ time: 700, line })),
      window,
    );
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it.each([
    ['password=hunter22 rest', 'hunter22'],
    ['{"api_key": "abc123def"}', 'abc123def'],
    ['Authorization: Bearer abcdefgh12345', 'abcdefgh12345'],
    ['postgres://app:s3cr3t@db/x', 's3cr3t'],
    ['key AKIAIOSFODNN7EXAMPLE used', 'AKIAIOSFODNN7EXAMPLE'],
    ['token eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl', 'eyJzdWIiOiIx'],
    ['using ghp_abcdefghij1234 now', 'abcdefghij'],
    ['mail to jane.doe@example.com', 'jane.doe'],
  ])('lose what looks secret: %s', (line, secret) => {
    expect(withoutSecrets(line)).not.toContain(secret);
  });

  it('keep what does not', () => {
    const line = 'connection to 10.0.0.1 refused after 3 tries';
    expect(withoutSecrets(line)).toBe(line);
  });
});
