'use client';
import { useMutation } from '@tanstack/react-query';
import { api, type AuditCheck } from '../lib/api.ts';
import { counted, when } from '../lib/format.ts';
import { useWorkspaceId } from '../lib/queries.ts';
import { Button, controlClass, Failure, Field, Notice } from './ui.tsx';

/** Asks the server to compute every seal of the log again. */
export function AuditCheckForm() {
  const id = useWorkspaceId();
  const check = useMutation({
    mutationFn: (noted: string) =>
      api<{ data: AuditCheck }>(
        'GET',
        `/workspaces/${id}/audit-logs/check${noted && `?fingerprint=${encodeURIComponent(noted)}`}`,
      ),
  });
  return (
    <section aria-labelledby="check" className="panel mb-10 max-w-3xl">
      <h2 id="check">Has anyone changed the log?</h2>
      <p className="mt-3 mb-5 text-soft">
        New entries are sealed every few seconds, and each seal builds on the one before. A change
        to a sealed entry breaks its seal.
      </p>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          const noted = new FormData(event.currentTarget).get('fingerprint') as string;
          check.mutate(noted.trim());
        }}
      >
        <Field
          label="Fingerprint you noted earlier (optional)"
          hint="It also shows whether someone replaced the log together with its seals."
        >
          {(ids) => (
            <input
              {...ids}
              name="fingerprint"
              autoComplete="off"
              spellCheck={false}
              className={`${controlClass} font-mono text-sm`}
            />
          )}
        </Field>
        <Button type="submit" disabled={check.isPending}>
          Check the log
        </Button>
      </form>
      <div className="mt-5 space-y-4">
        <Failure error={check.error} />
        <div role="status">{check.data && <Outcome check={check.data.data} />}</div>
      </div>
    </section>
  );
}

function Outcome({ check }: { check: AuditCheck }) {
  const { broken, matches, fingerprint } = check;
  return (
    <div className="space-y-3">
      {broken ? (
        <Notice kind="bad">
          <p className="text-bad">
            The log was changed. Seal {broken.number}, made {when(broken.sealedAt)}, no longer fits.
            Entries from then on cannot be trusted.
          </p>
        </Notice>
      ) : (
        <p>
          {check.sealed
            ? `All seals fit. They cover ${counted(check.sealed, 'entry', 'entries')}.`
            : 'Nothing is sealed yet.'}
        </p>
      )}
      {check.seals > 0 && !broken && (
        <p className="text-soft">
          {check.copied
            ? `${check.copied} of ${counted(check.seals, 'seal', 'seals')} have a copy outside this platform that nobody can change.`
            : 'No copy exists outside this platform. Whoever runs the server could rewrite the log and seal it again.'}
        </p>
      )}
      {matches === false && (
        <Notice kind="bad">
          <p className="text-bad">
            The fingerprint you noted does not belong to this log. The log was replaced or
            shortened, or the fingerprint is from another workspace.
          </p>
        </Notice>
      )}
      {matches && <p>The fingerprint you noted still fits.</p>}
      {check.unsealed > 0 && (
        <p className="text-soft">
          {counted(check.unsealed, 'entry', 'entries')} not sealed yet. Entries without a seal are
          not protected.
        </p>
      )}
      {fingerprint && !broken && (
        <div>
          <p className="text-soft">
            Fingerprint of now. Keep it somewhere outside this platform to compare later.
          </p>
          <p className="font-mono text-sm break-all">{fingerprint}</p>
        </div>
      )}
    </div>
  );
}
