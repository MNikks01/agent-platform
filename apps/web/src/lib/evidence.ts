import type { IncidentEvidence, IncidentReport } from '@platform/contracts';

/** In order of time. What has no time comes last, and what stayed normal is kept apart. */
export function sortEvidence(evidence: IncidentEvidence[]) {
  const changed = evidence
    .filter(({ state }) => state !== 'normal')
    .sort((a, b) => (a.at ?? '9').localeCompare(b.at ?? '9'));
  return { changed, normal: evidence.filter(({ state }) => state === 'normal') };
}

const LOG_STATE = {
  new: 'New',
  up: 'More',
  climbing: 'More and more',
  gone: 'Stopped',
  down: 'Fewer',
  normal: 'As many',
};

const amount = (value: number | null) =>
  value === null ? 'none' : Number(value.toPrecision(3)).toLocaleString();

export function measured({ kind, state, before, during }: IncidentEvidence): string {
  switch (kind) {
    case 'change':
      return '';
    case 'alert':
      return state === 'gone' ? 'Stopped firing' : 'Started firing';
    case 'log':
      return `${LOG_STATE[state]} log lines: ${amount(before ?? 0)} before, ${amount(during ?? 0)} during`;
    case 'metric':
      switch (state) {
        case 'up':
          return `Rose from ${amount(before)} to ${amount(during)}`;
        case 'down':
          return `Fell from ${amount(before)} to ${amount(during)}`;
        case 'new':
          return `Appeared, up to ${amount(during)}`;
        case 'gone':
          return `Stopped being reported. It was ${amount(before)}`;
        case 'climbing':
          return `Climbed steadily from ${amount(before)} to ${amount(during)}, since before the time examined`;
        case 'normal':
          return `Stayed around ${amount(during ?? before)}`;
      }
  }
}

/** Log lines and metric names come from elsewhere, and must not become links or pictures. */
export const plain = (text: string) =>
  text
    .replace(/[\\`*_{}[\]<>#|!~]/g, '\\$&')
    .replace(/https?:/g, (match) => `${match.slice(0, -1)}\\:`)
    .replace(/\s*\n\s*/g, ' ');

export const list = (items: string[]) => items.map((item) => `- ${item}`).join('\n');

/** A first draft of a postmortem, for people to complete. */
export function postmortem(report: IncidentReport): string {
  const byId = new Map(report.evidence.map((item) => [item.id, item]));
  const line = (item: IncidentEvidence) =>
    [`${item.at ?? 'time unknown'}: ${plain(item.title)}`, measured(item)]
      .filter(Boolean)
      .join('. ');
  const causes = report.causes.map((cause) =>
    [
      `### ${plain(cause.statement)}`,
      cause.strength === 'strong'
        ? 'Well supported, but not confirmed.'
        : `Weakly supported. ${cause.doubts.join(' ')}`,
      list(cause.supports.flatMap((id) => byId.get(id) ?? []).map(line)),
      `Recommended: ${plain(cause.recommendation)}`,
    ].join('\n\n'),
  );
  const sections: [string, string][] = [
    ['Summary', plain(report.summary)],
    ['Impact', plain(report.impact) || 'To be completed.'],
    ['Timeline (UTC)', list(sortEvidence(report.evidence).changed.map(line))],
    ['Possible causes', causes.join('\n\n')],
    ...(report.consulted?.checkedAt
      ? [
          [
            `In the cluster at ${report.consulted.checkedAt}`,
            [
              plain(report.consulted.summary),
              list(report.consulted.problems.map((p) => plain(`${p.title}, ${p.resource}`))),
            ].join('\n\n'),
          ] as [string, string],
        ]
      : []),
    ['Not known', list(report.unknowns.map(plain))],
    ['Follow-up work', list(report.followUps.map(plain))],
  ];
  return [
    `# Postmortem: ${plain(report.description).slice(0, 120)}`,
    `Draft written by an AI agent from metrics and logs between ${report.window.from} and ${report.window.to}. Check it before you rely on it.`,
    ...sections.map(([title, text]) => `## ${title}\n\n${text || 'Nothing was found.'}`),
    '',
  ].join('\n\n');
}
