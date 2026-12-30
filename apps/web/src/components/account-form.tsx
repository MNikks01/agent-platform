'use client';
import { useMutation } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Button, controlClass, Failure, Field } from './ui.tsx';

interface Input {
  name: string;
  label: string;
  type: 'text' | 'email' | 'password';
  autoComplete: string;
  hint?: string;
  minLength?: number;
  inputMode?: 'numeric';
}

export const EMAIL: Input = {
  name: 'email',
  label: 'Email',
  type: 'email',
  autoComplete: 'email',
};
export const CODE: Input = {
  name: 'code',
  label: 'Code',
  type: 'text',
  autoComplete: 'one-time-code',
  inputMode: 'numeric',
  hint: 'The six digits your authenticator app shows now.',
};
export const NEW_PASSWORD: Input = {
  name: 'password',
  label: 'Password',
  type: 'password',
  autoComplete: 'new-password',
  hint: 'At least 12 characters.',
  minLength: 12,
};

/** A short form whose page decides what happens on submit and what a failure means. */
export function AccountForm({
  title,
  inputs,
  action,
  submit,
  explain,
  heading: Heading = 'h1',
  before,
  children,
}: {
  title: string;
  heading?: 'h1' | 'h2';
  before?: ReactNode;
  inputs: Input[];
  action: string;
  submit: (values: Record<string, string>) => Promise<void>;
  explain?: (error: Error, values: Record<string, string>) => ReactNode;
  children?: ReactNode;
}) {
  const send = useMutation({ mutationFn: submit });
  const explained = send.error && explain?.(send.error, send.variables);
  return (
    <>
      <Heading>{title}</Heading>
      {before}
      <form
        // Sent before the page is ready, a GET would put the password into the address.
        method="post"
        className="mt-8 space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate(
            Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>,
          );
        }}
      >
        {inputs.map(({ label, hint, ...input }) => (
          <Field key={input.name} label={label} hint={hint}>
            {(ids) => <input {...ids} {...input} required className={controlClass} />}
          </Field>
        ))}
        {explained ?? <Failure error={send.error} />}
        <Button type="submit" kind="primary" disabled={send.isPending} className="w-full">
          {action}
        </Button>
      </form>
      <div className="mt-8 space-y-2 text-soft">{children}</div>
    </>
  );
}
