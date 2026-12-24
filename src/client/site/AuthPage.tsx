import { useState } from "react";
import { Link, useLocation } from "wouter";
import { api, ApiError } from "../api";
import { Mark } from "../ui/people";
import { useConfig } from "./config";

type Mode = "login" | "signup" | "upgrade";
const ACTION: Record<Mode, string> = { login: "Log in", signup: "Create account", upgrade: "Create account" };

export function AccountForm({ mode, initialName = "", onDone }: { mode: Mode; initialName?: string; onDone: (workspaceId?: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="account-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const input = { name: String(form.get("name") ?? ""), email: String(form.get("email")), password: String(form.get("password")) };
        setBusy(true);
        setError(null);
        try {
          if (mode === "login") {
            await api.login(input);
            onDone((await api.me()).workspaces[0]?.id);
          } else if (mode === "signup") onDone((await api.signup(input)).workspaceId);
          else {
            await api.upgrade(input);
            onDone();
          }
        } catch (problem) {
          setError(problem instanceof ApiError ? problem.message : "Something went wrong. Try again.");
          setBusy(false);
        }
      }}
    >
      {mode !== "login" && <label>Name <input name="name" autoComplete="name" defaultValue={initialName} maxLength={60} required /></label>}
      <label>Email <input name="email" type="email" autoComplete="email" maxLength={200} required /></label>
      <label>
        Password
        <input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? undefined : 10} maxLength={200} required />
        {mode !== "login" && <small>At least 10 characters.</small>}
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="button" disabled={busy}>{busy ? "One moment…" : ACTION[mode]}</button>
    </form>
  );
}

export function AuthPage({ mode }: { mode: "login" | "signup" }) {
  const [, navigate] = useLocation();
  const { email: canReset } = useConfig();
  return (
    <main className="centered">
      <Link href="/" className="brand"><Mark size={28} /> Boithok</Link>
      <h1>{ACTION[mode]}</h1>
      <AccountForm mode={mode} onDone={(id) => navigate(id ? `/w/${id}` : "/", { replace: true })} />
      {mode === "login"
        ? (
          <>
            {canReset && <p><Link href="/forgot">Forgot your password?</Link></p>}
            <p>New here? <Link href="/signup">Create an account</Link></p>
          </>
        )
        : <p>Already have an account? <Link href="/login">Log in</Link></p>}
    </main>
  );
}
