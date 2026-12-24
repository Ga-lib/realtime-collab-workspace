import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { api } from "../api";
import { Mark } from "../ui/people";

function useSubmit(work: (form: FormData) => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await work(new FormData(e.currentTarget));
    } catch (problem) {
      setError((problem as Error).message);
    }
    setBusy(false);
  };
  return { busy, error, onSubmit };
}

const Brand = () => <Link href="/" className="brand"><Mark size={28} /> Boithok</Link>;

export function ForgotPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const email = String(form.get("email"));
    await api.forgot(email);
    setSentTo(email);
  });
  if (sentTo) {
    return (
      <main className="centered">
        <Brand />
        <h1>Check your email</h1>
        <p>If {sentTo} has an account, a link is on its way. It works for one hour. Look in the spam folder too.</p>
        <p><Link href="/login">Back to login</Link></p>
      </main>
    );
  }
  return (
    <main className="centered">
      <Brand />
      <h1>Reset your password</h1>
      <p>Enter the email of your account. You get a link to choose a new password.</p>
      <form className="account-form" onSubmit={onSubmit}>
        <label>Email <input name="email" type="email" autoComplete="email" maxLength={200} required autoFocus /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="button" disabled={busy}>Send the link</button>
      </form>
      <p><Link href="/login">Back to login</Link></p>
    </main>
  );
}

export function ResetPage() {
  const [, navigate] = useLocation();
  const [token] = useState(() => location.hash.slice(1));
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api.reset(token, String(form.get("password")));
    const { workspaces } = await api.me();
    navigate(workspaces[0] ? `/w/${workspaces[0].id}` : "/", { replace: true });
  });
  return (
    <main className="centered">
      <Brand />
      <h1>Choose a new password</h1>
      <p>Every device that is logged in now will be logged out.</p>
      <form className="account-form" onSubmit={onSubmit}>
        <label>New password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required autoFocus /><small>At least 10 characters.</small></label>
        {error && <p className="error" role="alert">{error} <Link href="/forgot">Get a new link</Link></p>}
        <button type="submit" className="button" disabled={busy || !token}>Save and log in</button>
      </form>
    </main>
  );
}
