'use client';
import { FEEDBACK_PROBLEMS, type Feedback } from '@platform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { PROBLEM_LABEL, stars } from '../lib/feedback.ts';
import { when } from '../lib/format.ts';
import { Button, controlClass, Failure, Field } from './ui.tsx';

/** Lets people rate the report of a finished run, and shows what others said. */
export function ReportFeedback({
  workspaceId,
  executionId,
}: {
  workspaceId: string;
  executionId: string;
}) {
  const path = `/workspaces/${workspaceId}/executions/${executionId}/feedback`;
  const { data, error } = useQuery({
    queryKey: ['feedback', workspaceId, executionId],
    queryFn: () => api<{ data: Feedback[] }>('GET', path),
    select: (body) => body.data,
  });
  if (!data) return error ? <Failure error={error} /> : null;
  const others = data.filter(({ mine }) => !mine);
  return (
    <section aria-labelledby="feedback" className="panel mb-10 max-w-3xl">
      <h2 id="feedback">Was this report useful?</h2>
      <p className="mt-2 mb-5 text-soft">
        Your answer helps people judge and improve this agent. It changes nothing by itself, and no
        AI model gets it.
      </p>
      <Rating
        path={path}
        given={data.find(({ mine }) => mine)}
        changed={['feedback', workspaceId]}
      />
      {others.length > 0 && (
        <>
          <h3 className="mt-8 mb-3">What others said</h3>
          <ul className="space-y-4">
            {others.map((item) => (
              <li key={item.userId}>
                <Said item={item} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** One rating in words. */
export function Said({ item }: { item: Feedback }) {
  return (
    <>
      <p>
        <span className="font-semibold">{item.helpful ? 'Helpful' : 'Not helpful'}</span>
        <span className="text-soft">
          , {item.userName}, {when(item.updatedAt)}
        </span>
      </p>
      <p className="text-soft">
        Accuracy: {stars(item.accuracy)}. Evidence: {stars(item.evidence)}.
      </p>
      {item.problems.length > 0 && (
        <p>{item.problems.map((problem) => PROBLEM_LABEL[problem]).join('. ')}.</p>
      )}
      {item.comment && <p className="break-words whitespace-pre-wrap">{item.comment}</p>}
    </>
  );
}

function Rating({
  path,
  given,
  changed,
}: {
  path: string;
  given: Feedback | undefined;
  changed: string[];
}) {
  const cache = useQueryClient();
  const save = useMutation({
    mutationFn: (body: object) => api('PUT', path, body),
    onSuccess: () => cache.invalidateQueries({ queryKey: changed }),
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const rating = (name: string) => Number(form.get(name)) || null;
        save.mutate({
          helpful: form.get('helpful') === 'yes',
          accuracy: rating('accuracy'),
          evidence: rating('evidence'),
          problems: form.getAll('problems'),
          comment: form.get('comment'),
        });
      }}
    >
      <fieldset disabled={save.isPending} className="space-y-5">
        <fieldset>
          <legend className="font-semibold">Your verdict</legend>
          <div className="mt-2 flex gap-x-8">
            {[
              ['yes', 'Helpful'],
              ['no', 'Not helpful'],
            ].map(([value, label]) => (
              <label key={value} className="flex min-h-10 items-center gap-2">
                <input
                  type="radio"
                  name="helpful"
                  value={value}
                  required
                  defaultChecked={given && given.helpful === (value === 'yes')}
                  className="size-5"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-5 sm:grid-cols-2">
          <Scale name="accuracy" label="Accuracy" value={given?.accuracy} />
          <Scale name="evidence" label="Quality of the evidence" value={given?.evidence} />
        </div>
        <fieldset>
          <legend className="font-semibold">What was wrong, if anything</legend>
          <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
            {FEEDBACK_PROBLEMS.map((problem) => (
              <label key={problem} className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  name="problems"
                  value={problem}
                  defaultChecked={given?.problems.includes(problem)}
                  className="size-5"
                />
                {PROBLEM_LABEL[problem]}
              </label>
            ))}
          </div>
        </fieldset>
        <Field
          label="Comment"
          hint="Which findings are wrong or missing? Everyone who may see this run can read it."
        >
          {(ids) => (
            <textarea
              {...ids}
              name="comment"
              rows={3}
              maxLength={2000}
              defaultValue={given?.comment}
              className={controlClass}
            />
          )}
        </Field>
        <Button type="submit">{given ? 'Change my feedback' : 'Send feedback'}</Button>
      </fieldset>
      <Failure error={save.error} />
      <p role="status" className="mt-2">
        {save.isSuccess && 'Feedback saved.'}
      </p>
    </form>
  );
}

function Scale({
  name,
  label,
  value,
}: {
  name: string;
  label: string;
  value: number | null | undefined;
}) {
  return (
    <Field label={label}>
      {(ids) => (
        <select {...ids} name={name} defaultValue={value ?? ''} className={controlClass}>
          <option value="">No rating</option>
          <option value="5">5, very good</option>
          <option value="4">4</option>
          <option value="3">3</option>
          <option value="2">2</option>
          <option value="1">1, very poor</option>
        </select>
      )}
    </Field>
  );
}
