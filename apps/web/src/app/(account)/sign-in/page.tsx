'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { AccountForm, CODE, EMAIL } from '../../../components/account-form.tsx';
import { Button, Failure, Notice } from '../../../components/ui.tsx';
import { api, ApiError } from '../../../lib/api.ts';
import { safePath } from '../../../lib/format.ts';

export default function SignIn() {
  const params = useSearchParams();
  const router = useRouter();
  const cache = useQueryClient();
  const next = safePath(params.get('next'));
  const [step, setStep] = useState<'password' | 'app' | 'recovery'>('password');
  const enter = () => {
    cache.clear();
    router.replace(next);
  };
  if (step !== 'password') {
    const usesApp = step === 'app';
    return (
      <AccountForm
        key={step}
        title={usesApp ? 'Enter your code' : 'Use a recovery code'}
        action="Continue"
        inputs={[
          usesApp
            ? CODE
            : {
                name: 'code',
                label: 'Recovery code',
                type: 'text',
                autoComplete: 'off',
                hint: 'Each code works once.',
              },
        ]}
        submit={async ({ code }) => {
          const path = usesApp ? 'verify-totp' : 'verify-backup-code';
          await api('POST', `/auth/two-factor/${path}`, { code: code!.trim() });
          enter();
        }}
      >
        <Button onClick={() => setStep(usesApp ? 'recovery' : 'app')}>
          {usesApp ? 'Use a recovery code instead' : 'Use your authenticator app instead'}
        </Button>
      </AccountForm>
    );
  }
  return (
    <>
      {params.has('verified') && !params.has('error') && (
        <div className="mb-8">
          <Notice kind="good" role="status">
            Your email is verified. Sign in to continue.
          </Notice>
        </div>
      )}
      {params.has('error') && (
        <div className="mb-8">
          <Notice kind="bad" role="alert">
            That verification link no longer works. Sign in to get a new one.
          </Notice>
        </div>
      )}
      <AccountForm
        title="Sign in"
        action="Sign in"
        inputs={[
          EMAIL,
          {
            name: 'password',
            label: 'Password',
            type: 'password',
            autoComplete: 'current-password',
          },
        ]}
        submit={async (values) => {
          const answer = await api<{ twoFactorRedirect?: boolean }>(
            'POST',
            '/auth/sign-in/email',
            values,
          );
          if (answer.twoFactorRedirect) setStep('app');
          else enter();
        }}
        explain={(error, { email }) =>
          error instanceof ApiError && error.code === 'EMAIL_NOT_VERIFIED' ? (
            <Unverified email={email!} />
          ) : undefined
        }
      >
        <p>
          <Link href="/forgot-password">Reset your password</Link>
        </p>
        <p>
          New here? <Link href="/sign-up">Create an account</Link>
        </p>
      </AccountForm>
    </>
  );
}

function Unverified({ email }: { email: string }) {
  const resend = useMutation({
    mutationFn: () =>
      api('POST', '/auth/send-verification-email', {
        email,
        callbackURL: `${location.origin}/sign-in?verified=1`,
      }),
  });
  return (
    <Notice kind="bad" role="alert">
      <p className="mb-3">Verify your email before you sign in. The link is in your inbox.</p>
      {resend.isSuccess ? (
        <p>A new link is on its way to {email}.</p>
      ) : (
        <Button onClick={() => resend.mutate()} disabled={resend.isPending}>
          Send the link again
        </Button>
      )}
      <Failure error={resend.error} />
    </Notice>
  );
}
