'use client';
import Link from 'next/link';
import { useState } from 'react';
import { AccountForm, EMAIL } from '../../../components/account-form.tsx';
import { api } from '../../../lib/api.ts';

export default function ForgotPassword() {
  const [sent, setSent] = useState(false);
  if (sent) {
    return (
      <div role="status">
        <h1>Check your email</h1>
        <p className="mt-4">If that address has an account, a reset link is on its way.</p>
      </div>
    );
  }
  return (
    <AccountForm
      title="Reset your password"
      action="Send reset link"
      inputs={[EMAIL]}
      submit={async ({ email }) => {
        const redirectTo = `${location.origin}/reset-password`;
        await api('POST', '/auth/request-password-reset', { email, redirectTo });
        setSent(true);
      }}
    >
      <p>
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </AccountForm>
  );
}
