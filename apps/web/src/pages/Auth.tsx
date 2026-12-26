import { zodResolver } from '@hookform/resolvers/zod';
import { type ReactNode, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import type { z } from 'zod';
import { ApiError } from '@pa/api-client';
import * as v from '@pa/shared-validation';
import { Button, ErrorNote, Field } from '../components/ui';
import { api, endSession, messageOf } from '../services/api';
import { useSession } from '../stores/session';

function Shell({ title, intro, children, footer }: { title: string; intro?: string; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · Personal Assistant`;
  }, [title]);
  return (
    <main className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <img src="/icon.svg" alt="Personal Assistant" className="mb-6 size-11" />
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {intro && <p className="mt-1.5 text-muted">{intro}</p>}
        <div className="mt-6">{children}</div>
        {footer && <p className="mt-6 text-sm text-muted">{footer}</p>}
      </div>
    </main>
  );
}
const A = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="font-medium text-accent underline underline-offset-2">
    {children}
  </Link>
);

interface Input {
  name: string;
  label: string;
  type: string;
  auto: string;
  hint?: string;
}
function AuthForm({
  schema,
  inputs,
  submit,
  button,
}: {
  schema: z.ZodObject;
  inputs: Input[];
  submit: (v: any) => Promise<unknown>;
  button: string;
}) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Record<string, any>>({
    resolver: zodResolver(schema as any) as any,
    defaultValues: Object.fromEntries(inputs.map((i) => [i.name, ''])),
  });
  const go = handleSubmit(async (values) => {
    try {
      await submit(values);
    } catch (e) {
      let placed = false;
      if (e instanceof ApiError)
        for (const [k, m] of Object.entries(e.fields))
          if (inputs.some((i) => i.name === k)) {
            setError(k, { message: m });
            placed = true;
          }
      if (!placed) setError('root', { message: messageOf(e) });
    }
  });
  return (
    <form onSubmit={go} noValidate className="space-y-4">
      {inputs.map((i) => (
        <Field key={i.name} label={i.label} hint={i.hint} error={errors[i.name]?.message as string}>
          {(a) => <input className="control" type={i.type} autoComplete={i.auto} {...a} {...register(i.name)} />}
        </Field>
      ))}
      {errors.root?.message && <ErrorNote error={errors.root.message} />}
      <Button type="submit" variant="primary" busy={isSubmitting} className="w-full">
        {button}
      </Button>
    </form>
  );
}
const emailInput: Input = { name: 'email', label: 'Email', type: 'email', auto: 'email' };
const newPassword: Input = { name: 'password', label: 'Password', type: 'password', auto: 'new-password', hint: 'At least 10 characters' };

export const Login = () => (
  <Shell
    title="Sign in"
    footer={
      <>
        New here? <A to="/register">Create an account</A>
      </>
    }
  >
    <AuthForm
      schema={v.loginSchema}
      button="Sign in"
      inputs={[emailInput, { name: 'password', label: 'Password', type: 'password', auto: 'current-password' }]}
      submit={async (b) => useSession.getState().set((await api.auth.login(b)).user)}
    />
    <p className="mt-4 text-sm">
      <A to="/forgot-password">Forgot your password?</A>
    </p>
  </Shell>
);
export const Register = () => (
  <Shell
    title="Create your account"
    intro="Tasks, plans, files and an assistant that asks before it acts."
    footer={
      <>
        Already have an account? <A to="/login">Sign in</A>
      </>
    }
  >
    <AuthForm
      schema={v.registerSchema}
      button="Create account"
      inputs={[{ name: 'name', label: 'Full name', type: 'text', auto: 'name' }, emailInput, newPassword]}
      submit={async (b) =>
        useSession.getState().set((await api.auth.register({ ...b, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })).user)
      }
    />
  </Shell>
);
export function ForgotPassword() {
  const [sent, setSent] = useState('');
  return (
    <Shell
      title="Reset your password"
      intro={sent || 'Enter your email and we’ll send a link to choose a new password.'}
      footer={<A to="/login">Back to sign in</A>}
    >
      {!sent && (
        <AuthForm
          schema={v.forgotPasswordSchema}
          button="Send link"
          inputs={[emailInput]}
          submit={async (b) => setSent((await api.auth.forgotPassword(b.email)).message)}
        />
      )}
    </Shell>
  );
}
/** Tokens travel in the URL fragment, which browsers never send to servers or in Referer headers. */
const tokenFromUrl = () => new URLSearchParams(location.hash.slice(1)).get('token') ?? '';

export function ResetPassword() {
  const [token] = useState(tokenFromUrl);
  const go = useNavigate();
  const [done, setDone] = useState('');
  return (
    <Shell title="Choose a new password" intro={done || 'This signs you out on every device.'}>
      {done ? (
        <Button variant="primary" onClick={() => go('/login')}>
          Sign in
        </Button>
      ) : (
        <AuthForm
          schema={v.resetPasswordSchema.pick({ password: true })}
          button="Change password"
          inputs={[newPassword]}
          submit={async (b) => {
            setDone((await api.auth.resetPassword({ ...b, token })).message);
            endSession();
          }}
        />
      )}
    </Shell>
  );
}
let verifying: Promise<string> | null = null; // the link works once; React may run the effect twice
export function VerifyEmail() {
  const [state, set] = useState<{ ok?: string; error?: string }>({});
  useEffect(() => {
    verifying ??= api.auth.verifyEmail(tokenFromUrl()).then((r) => r.message);
    verifying.then(
      (ok) => {
        set({ ok });
        const { user, set: setUser } = useSession.getState();
        if (user) setUser({ ...user, emailVerified: true });
      },
      (e) => set({ error: messageOf(e) }),
    );
  }, []);
  return (
    <Shell title="Email verification" intro={state.ok ?? (state.error ? undefined : 'Checking your link…')} footer={<A to="/">Continue</A>}>
      {state.error && <ErrorNote error={state.error} />}
    </Shell>
  );
}
