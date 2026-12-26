'use client';
import Link from 'next/link';
import { useState } from 'react';
import { AccountForm, EMAIL, NEW_PASSWORD } from '../../../components/account-form.tsx';
import { api } from '../../../lib/api.ts';

export default function SignUp() {
  const [sentTo, setSentTo] = useState<string>();
  if (sentTo) {
    return (
      <div role="status">
        <h1>Check your email</h1>
        <p className="mt-4">
          We sent a link to {sentTo}. Open it to verify your address, then sign in.
        </p>
        <p className="mt-4 text-soft">
          If you came from an invitation, open the invitation link again after you sign in.
        </p>
      </div>
    );
  }
  return (
    <AccountForm
      title="Create an account"
      action="Create account"
      inputs={[
        { name: 'name', label: 'Name', type: 'text', autoComplete: 'name' },
        EMAIL,
        NEW_PASSWORD,
      ]}
      submit={async (values) => {
        const callbackURL = `${location.origin}/sign-in?verified=1`;
        await api('POST', '/auth/sign-up/email', { ...values, callbackURL });
        setSentTo(values.email);
      }}
    >
      <p>
        Have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </AccountForm>
  );
}
