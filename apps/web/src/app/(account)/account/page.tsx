'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { TwoFactor } from '../../../components/two-factor.tsx';
import { Button, Failure, Loading } from '../../../components/ui.tsx';
import { api, type Account } from '../../../lib/api.ts';
import { deviceName, when } from '../../../lib/format.ts';

export default function AccountPage() {
  const account = useQuery({
    queryKey: ['account'],
    queryFn: () => api<{ data: Account }>('GET', '/account'),
  });
  if (!account.data) return account.error ? <Failure error={account.error} /> : <Loading />;
  const { name, email, twoFactorEnabled, sessions } = account.data.data;
  return (
    <div className="space-y-12">
      <div>
        <h1>Your account</h1>
        <p className="mt-3 break-words text-soft">
          {name}, {email}
        </p>
        <p className="mt-3">
          <Link href="/">Back to your workspace</Link>
        </p>
      </div>
      <TwoFactor enabled={twoFactorEnabled} />
      <Devices sessions={sessions} />
    </div>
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
    <section>
      <h2>Signed-in devices</h2>
      <ul className="mt-4 divide-y divide-line border-y border-line">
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
