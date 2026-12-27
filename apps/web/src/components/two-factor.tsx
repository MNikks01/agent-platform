'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { encode } from 'uqr';
import { api } from '../lib/api.ts';
import { AccountForm, CODE } from './account-form.tsx';
import { Button } from './ui.tsx';

interface Setup {
  totpURI: string;
  backupCodes: string[];
}
const PASSWORD = {
  name: 'password',
  label: 'Your password',
  type: 'password',
  autoComplete: 'current-password',
} as const;

/** Turns the second factor on and off. The secret stays on this page: the QR code is drawn here. */
export function TwoFactor({ enabled }: { enabled: boolean }) {
  const cache = useQueryClient();
  const [step, setStep] = useState<'idle' | 'password' | 'renew' | 'off'>('idle');
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const refresh = () => cache.invalidateQueries({ queryKey: ['account'] });
  const close = () => {
    setStep('idle');
    setSetup(undefined);
    setCodes(undefined);
  };
  const cancel = <Button onClick={close}>Cancel</Button>;

  if (codes) {
    return (
      <section>
        <h2>Save your recovery codes</h2>
        <p className="mt-3">
          If you lose your phone, each of these signs you in once. They are not shown again, so keep
          them somewhere safe.
        </p>
        <ul className="my-5 grid grid-cols-2 gap-2 rounded-md border border-line p-4 font-mono">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button kind="primary" onClick={close}>
          I have saved them
        </Button>
      </section>
    );
  }
  if (setup) {
    return (
      <section>
        <AccountForm
          heading="h2"
          title="Connect your authenticator app"
          action="Turn on"
          inputs={[CODE]}
          before={<SetupKey link={setup.totpURI} />}
          submit={async ({ code }) => {
            await api('POST', '/auth/two-factor/verify-totp', { code: code!.trim() });
            setCodes(setup.backupCodes);
            await refresh();
          }}
        >
          {cancel}
        </AccountForm>
      </section>
    );
  }
  if (step === 'password') {
    return (
      <section>
        <AccountForm
          heading="h2"
          title="Turn on the second step"
          action="Continue"
          inputs={[PASSWORD]}
          submit={async ({ password }) =>
            setSetup(await api<Setup>('POST', '/auth/two-factor/enable', { password }))
          }
        >
          {cancel}
        </AccountForm>
      </section>
    );
  }
  if (step === 'renew') {
    return (
      <section>
        <AccountForm
          heading="h2"
          title="Replace your recovery codes"
          action="Get new codes"
          inputs={[PASSWORD]}
          submit={async ({ password }) => {
            const path = '/auth/two-factor/generate-backup-codes';
            setCodes((await api<Setup>('POST', path, { password })).backupCodes);
          }}
        >
          <p className="mb-3">The old codes stop working.</p>
          {cancel}
        </AccountForm>
      </section>
    );
  }
  if (step === 'off') {
    return (
      <section>
        <AccountForm
          heading="h2"
          title="Turn off the second step"
          action="Turn off"
          inputs={[PASSWORD]}
          submit={async ({ password }) => {
            await api('POST', '/auth/two-factor/disable', { password });
            await refresh();
            close();
          }}
        >
          <p className="mb-3">Your password alone will then open this account.</p>
          {cancel}
        </AccountForm>
      </section>
    );
  }
  return (
    <section>
      <h2>Second step at sign-in</h2>
      <p className="mt-3 mb-5">
        {enabled
          ? 'On. Signing in needs your password and a code from your authenticator app.'
          : 'Off. Anyone with your password can sign in. With an authenticator app, they also need your phone.'}
      </p>
      {enabled ? (
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setStep('renew')}>Replace recovery codes</Button>
          <Button onClick={() => setStep('off')}>Turn off</Button>
        </div>
      ) : (
        <Button kind="primary" onClick={() => setStep('password')}>
          Turn on
        </Button>
      )}
    </section>
  );
}

function SetupKey({ link }: { link: string }) {
  const { data, size } = encode(link, { border: 3 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return (
    <div className="mt-5 space-y-4">
      <p>Scan this with the app, then enter the code that it shows.</p>
      {/* Black on white in both themes, or cameras cannot read it. */}
      <svg
        role="img"
        aria-label="QR code for your authenticator app"
        viewBox={`0 0 ${size} ${size}`}
        className="w-56 rounded-md"
        shapeRendering="crispEdges"
      >
        <path fill="#fff" d={`M0 0h${size}v${size}H0z`} />
        <path fill="#000" d={path} />
      </svg>
      <p>
        No camera? Enter this key in the app:{' '}
        <code className="font-mono break-all">{new URL(link).searchParams.get('secret')}</code>
      </p>
    </div>
  );
}
