import type { ResearchReport as Report } from '@platform/contracts';

type Claim = Report['claims'][number];

const STATUS: Record<Claim['status'], string> = {
  corroborated: 'Two or more sites agree',
  single_source: 'One site says so',
  disputed: 'Sources disagree',
  unverified: 'Not used: failed the check',
};

/** Each number in the text leads to the passage behind it, and each passage to its page. */
export function ResearchReport({ report }: { report: Report }) {
  const used = report.claims.filter((claim) => claim.status !== 'unverified');
  const dropped = report.claims.filter((claim) => claim.status === 'unverified');
  const numbers = new Map(used.map((claim, index) => [claim.id, index + 1]));
  const sources = new Map(report.sources.map((source) => [source.id, source]));

  const paragraphs = (items: Report['answer']) =>
    items.map(({ text, claims }, index) => (
      <p key={index}>
        {text} {claims.length === 0 && <span className="text-bad">(no source given)</span>}
        {claims.map((id) => (
          <a
            key={id}
            href={`#claim-${id}`}
            aria-label={`Evidence ${numbers.get(id)}`}
            className="mr-1 inline-block min-w-6 rounded-sm border border-line px-1 text-center text-sm hover:bg-panel"
          >
            {numbers.get(id)}
          </a>
        ))}
      </p>
    ));
  const evidence = (claim: Claim) => {
    const source = sources.get(claim.sourceId);
    return (
      <>
        <p className="font-semibold">{claim.statement}</p>
        <blockquote className="border-l-4 border-line pl-3 text-soft">{claim.quote}</blockquote>
        <p className="text-sm">
          {STATUS[claim.status]}
          {source && (
            <>
              {'. From '}
              <PageLink url={source.url} title={source.title} />
            </>
          )}
        </p>
      </>
    );
  };

  return (
    <div className="space-y-10">
      <div className="max-w-prose space-y-4 text-lg">
        {report.answer.length ? paragraphs(report.answer) : <p>No checked answer was found.</p>}
      </div>
      {report.sections.map(({ heading, paragraphs: items }, index) => (
        <section key={index} className="max-w-prose space-y-3">
          <h3>{heading}</h3>
          {paragraphs(items)}
        </section>
      ))}
      {report.disputes.length > 0 && (
        <section className="max-w-prose space-y-3">
          <h3>Where sources disagree</h3>
          {paragraphs(report.disputes.map((item) => ({ ...item, text: item.explanation })))}
        </section>
      )}
      {used.length > 0 && (
        <section>
          <h3 className="mb-4">Evidence</h3>
          <ol className="max-w-prose space-y-6">
            {used.map((claim) => (
              <li
                key={claim.id}
                id={`claim-${claim.id}`}
                className="scroll-mt-6 space-y-2 rounded-md p-3 target:bg-panel"
              >
                <span className="text-sm text-soft">{numbers.get(claim.id)}</span>
                {evidence(claim)}
              </li>
            ))}
          </ol>
        </section>
      )}
      {report.gaps.length > 0 && (
        <section className="max-w-prose">
          <h3 className="mb-3">What this report could not cover</h3>
          <ul className="list-disc space-y-1 pl-5 break-words">
            {report.gaps.map((gap, index) => (
              <li key={index}>{gap}</li>
            ))}
          </ul>
        </section>
      )}
      {dropped.length > 0 && (
        <details className="max-w-prose">
          <summary className="cursor-pointer">Claims that were not used ({dropped.length})</summary>
          <ul className="mt-4 space-y-6">
            {dropped.map((claim) => (
              <li key={claim.id} className="space-y-2">
                {evidence(claim)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Addresses come from the web, so anything but http and https stays plain text. */
function PageLink({ url, title }: { url: string; title: string }) {
  const { protocol, hostname } = new URL(url, 'about:blank');
  const label = title || hostname;
  if (protocol !== 'https:' && protocol !== 'http:') return label;
  return (
    <>
      <a href={url} target="_blank" rel="noreferrer noopener">
        {label}
      </a>{' '}
      ({hostname}, opens in a new tab)
    </>
  );
}
