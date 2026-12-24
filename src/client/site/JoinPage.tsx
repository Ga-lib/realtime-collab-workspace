import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import type { Me } from "../../shared/model";
import type { Role } from "../../shared/roles";
import { api } from "../api";
import { Mark } from "../ui/people";

const CAN: Record<Role, string> = { owner: "manage", editor: "edit", commenter: "read and comment on", viewer: "read" };

export function JoinPage({ token }: { token: string }) {
  const [invite, setInvite] = useState<{ workspace: string; role: Role } | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, navigate] = useLocation();

  useEffect(() => {
    void Promise.all([api.invite(token), api.me().catch(() => null)]).then(
      ([found, account]) => {
        setMe(account?.me ?? null);
        setInvite(found);
      },
      (e: Error) => setError(e.message),
    );
  }, [token]);

  return (
    <main className="centered">
      <Link href="/" className="brand"><Mark size={28} /> Boithok</Link>
      {!invite && <h1>{error ? "This link does not work" : "Checking the invite…"}</h1>}
      {invite && (
        <>
          <h1>Join {invite.workspace}</h1>
          <p>You will be able to {CAN[invite.role]} everything in this workspace.</p>
          <form className="account-form" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const name = me ? undefined : String(new FormData(e.currentTarget).get("name"));
              navigate(`/w/${(await api.acceptInvite(token, name)).workspaceId}`, { replace: true });
            } catch (problem) {
              setError((problem as Error).message);
              setBusy(false);
            }
          }}>
            {me ? <p>You are joining as <strong>{me.name}</strong>.</p> : (
              <label>Your name <input name="name" autoComplete="name" maxLength={60} required autoFocus /><small>Others see this next to your cursor. No account needed.</small></label>
            )}
            <button type="submit" className="button" disabled={busy}>Join workspace</button>
          </form>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}
