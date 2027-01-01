'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AccountForm } from '../../components/account-form.tsx';
import { TwoFactor } from '../../components/two-factor.tsx';
import { Button, Failure, LinkButton, Loading, PageHead } from '../../components/ui.tsx';
import { api, type Account } from '../../lib/api.ts';
import { deviceName, when } from '../../lib/format.ts';

export default function AccountPage() {
  const account = useQuery({
    queryKey: ['account'],
    queryFn: () => api<{ data: Account }>('GET', '/account'),
  });
  if (!account.data)
    return account.error ? <Failure error={account.error} /> : <Loading shape="page" />;
  const { name, email, twoFactorEnabled, sessions } = account.data.data;
  return (
    <>
      <PageHead
        title="Your account"
        action={<LinkButton href="/">Back to your workspace</LinkButton>}
      >
        <span className="break-words">
          {name}, {email}
        </span>
      </PageHead>
      <div className="grid gap-6">
        <TwoFactor enabled={twoFactorEnabled} />
        <Devices sessions={sessions} />
        <DeleteAccount />
      </div>
    </>
  );
}

function DeleteAccount() {
  const cache = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <section className="panel">
        <h2>Delete your account</h2>
        <p className="mt-3 mb-5">
          Your name, email and sign-in are erased. Runs you started stay in their workspaces, under
          “Deleted person”.
        </p>
        <Button onClick={() => setOpen(true)}>Delete account</Button>
      </section>
    );
  }
  return (
    <section className="panel">
      <AccountForm
        heading="h2"
        title="Delete your account"
        action="Delete for good"
        inputs={[
          {
            name: 'password',
            label: 'Your password',
            type: 'password',
            autoComplete: 'current-password',
            hint: 'Nobody can undo this.',
          },
        ]}
        submit={async ({ password }) => {
          await api('DELETE', '/account', { password });
          cache.clear();
          router.replace('/sign-in');
        }}
      >
        <Button onClick={() => setOpen(false)}>Cancel</Button>
      </AccountForm>
    </section>
  );
}

interface Leaving {
  /** Every other device when absent. */
  id?: string;
  done: string;
}

function Devices({ sessions }: { sessions: Account['sessions'] }) {
  const cache = useQueryClient();
  const [left, setLeft] = useState('');
  const signOut = useMutation({
    mutationFn: ({ id }: Leaving) =>
      api('DELETE', id ? `/account/sessions/${id}` : '/account/sessions'),
    onSuccess: async (_, { done }) => {
      setLeft(done);
      await cache.invalidateQueries({ queryKey: ['account'] });
    },
  });
  return (
    <section className="panel">
      <h2>Signed-in devices</h2>
      <ul className="mt-4 divide-y divide-line">
        {sessions.map(({ id, current, ipAddress, userAgent, signedInAt }) => {
          const device = deviceName(userAgent) ?? 'Unknown device';
          return (
            <li key={id} className="flex flex-wrap items-center gap-3 py-4">
              <div className="mr-auto">
                <p className="font-semibold">
                  {device}
                  {current && <span className="font-normal text-good"> (this device)</span>}
                </p>
                <p className="text-sm text-soft">
                  {ipAddress ? `From ${ipAddress}, ` : ''}signed in {when(signedInAt)}
                </p>
              </div>
              {!current && (
                <Button
                  disabled={signOut.isPending}
                  aria-label={`Sign out ${device}, signed in ${when(signedInAt)}`}
                  onClick={() => signOut.mutate({ id, done: `${device} is signed out.` })}
                >
                  Sign out
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <p role="status" className="mt-3 text-good">
        {left}
      </p>
      <Failure error={signOut.error} />
      {sessions.length > 1 && (
        <Button
          className="mt-4"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate({ done: 'All other devices are signed out.' })}
        >
          Sign out everywhere else
        </Button>
      )}
    </section>
  );
}
