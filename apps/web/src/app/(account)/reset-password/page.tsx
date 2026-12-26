'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AccountForm, NEW_PASSWORD } from '../../../components/account-form.tsx';
import { api } from '../../../lib/api.ts';

export default function ResetPassword() {
  const token = useSearchParams().get('token');
  const router = useRouter();
  if (!token) {
    return (
      <>
        <h1>This reset link no longer works</h1>
        <p className="mt-4">
          Links expire after an hour and work once.{' '}
          <Link href="/forgot-password">Get a new one</Link>
        </p>
      </>
    );
  }
  return (
    <AccountForm
      title="Choose a new password"
      action="Save password"
      inputs={[{ ...NEW_PASSWORD, label: 'New password' }]}
      submit={async ({ password }) => {
        await api('POST', '/auth/reset-password', { token, newPassword: password });
        router.replace('/sign-in');
      }}
    >
      <p>Saving signs you out everywhere else.</p>
    </AccountForm>
  );
}
