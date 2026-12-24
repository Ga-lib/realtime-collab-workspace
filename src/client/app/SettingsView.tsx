import { Copy, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import type { Invite, Member } from "../../shared/model";
import { ROLES, type Role } from "../../shared/roles";
import { api } from "../api";
import { forgetEverything } from "../offline";
import { AccountForm } from "../site/AuthPage";
import { Avatar } from "../ui/people";
import { toast } from "../ui/toast";
import { useConfig } from "../site/config";
import { useCan, useWorkspace } from "./store";
import type { Account } from "./Workspace";

export const ROLE_NAMES: Record<Role, string> = { owner: "Owner", editor: "Editor", commenter: "Commenter", viewer: "Viewer" };

/** Runs a request and shows the reason when it fails. */
async function attempt(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (error) {
    toast((error as Error).message);
    return false;
  }
}

export function SettingsView({ account, onChanged }: { account: Account; onChanged: () => void }) {
  const canManage = useCan("manage");
  return (
    <div className="settings">
      <h1>People and settings</h1>
      <People />
      {canManage && <Invites />}
      <You account={account} onChanged={onChanged} />
      <WorkspaceSettings onChanged={onChanged} />
    </div>
  );
}

function People() {
  const id = useWorkspace((s) => s.id);
  const you = useWorkspace((s) => s.you);
  const members = useWorkspace((s) => s.tables.member);
  const online = useWorkspace((s) => s.presence);
  const canManage = useCan("manage");
  const list = Object.values(members).sort((a, b) => a.joinedAt - b.joinedAt);
  const remove = (m: Member) => {
    if (confirm(`Remove ${m.name} from this workspace? They lose access at once.`)) void attempt(() => api.removeMember(id, m.id));
  };
  return (
    <section>
      <h2>People</h2>
      <ul className="people">
        {list.map((m) => (
          <li key={m.id}>
            <Avatar person={m} size={32} label={false} />
            <span>
              <strong>{m.name}{m.id === you && " (you)"}</strong>
              <small>{online.some((p) => p.userId === m.id) ? "Online now" : "Offline"}{m.isGuest && ", guest"}</small>
            </span>
            {canManage ? (
              <>
                <select aria-label={`Role of ${m.name}`} value={m.role} onChange={(e) => attempt(() => api.setRole(id, m.id, e.target.value as Role))}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
                </select>
                {m.id !== you && <button type="button" className="icon-button" aria-label={`Remove ${m.name}`} title="Remove" onClick={() => remove(m)}><Trash2 size={16} /></button>}
              </>
            ) : <span>{ROLE_NAMES[m.role]}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Invites() {
  const id = useWorkspace((s) => s.id);
  const [role, setRole] = useState<Role>("editor");
  const [invites, setInvites] = useState<Invite[]>([]);
  const [sending, setSending] = useState(false);
  const { email: canEmail } = useConfig();
  const isGuest = useWorkspace((s) => s.tables.member[s.you]?.isGuest);
  useEffect(() => {
    api.invites(id).then((r) => setInvites(r.invites), (e: Error) => toast(e.message));
  }, [id]);
  const address = (i: Invite) => `${location.origin}/join/${i.token}`;
  const copy = async (i: Invite) => {
    try {
      await navigator.clipboard.writeText(address(i));
      toast("Invite link copied.");
    } catch {
      toast("Select the link and copy it.");
    }
  };
  return (
    <section>
      <h2>Invite links</h2>
      <p>Anyone with a link can join with its role. Links stop working after 7 days.</p>
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        void attempt(async () => {
          const { invite } = await api.createInvite(id, role);
          setInvites((list) => [invite, ...list]);
          await copy(invite);
        });
      }}>
        <select aria-label="Role for new people" value={role} onChange={(e) => setRole(e.target.value as Role)}>
          <option value="editor">Can edit</option>
          <option value="commenter">Can comment</option>
          <option value="viewer">Can view</option>
        </select>
        <button type="submit" className="button">Create invite link</button>
      </form>
      {canEmail && !isGuest && (
        <form className="row" onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const email = String(new FormData(form).get("email"));
          setSending(true);
          void attempt(async () => {
            const { invite } = await api.createInvite(id, role, email);
            setInvites((list) => [invite, ...list]);
            form.reset();
            toast(`Invite sent to ${invite.email}.`);
          }).then(() => setSending(false));
        }}>
          <label className="grow">Or send it by email <input name="email" type="email" maxLength={200} placeholder="name@example.com" required /></label>
          <button type="submit" className="button quiet-button" disabled={sending}>{sending ? "Sending…" : "Send invite"}</button>
        </form>
      )}
      <ul className="invites">
        {invites.map((i) => (
          <li key={i.token}>
            <input readOnly aria-label={`Invite link for ${ROLE_NAMES[i.role]}`} value={address(i)} onFocus={(e) => e.target.select()} />
            <small>{i.email && `Sent to ${i.email}. `}{ROLE_NAMES[i.role]}, until {new Date(i.expiresAt).toLocaleDateString()}</small>
            <button type="button" className="icon-button" aria-label="Copy link" title="Copy link" onClick={() => copy(i)}><Copy size={16} /></button>
            <button type="button" className="icon-button" aria-label="Turn off link" title="Turn off link" onClick={() => attempt(async () => {
              await api.deleteInvite(id, i.token);
              setInvites((list) => list.filter((x) => x.token !== i.token));
            })}><Trash2 size={16} /></button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function You({ account: { me }, onChanged }: { account: Account; onChanged: () => void }) {
  const [, navigate] = useLocation();
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "");
  const pickTheme = (value: string) => {
    setTheme(value);
    if (value) document.documentElement.dataset.theme = value;
    else delete document.documentElement.dataset.theme;
    try {
      if (value) localStorage.setItem("theme", value);
      else localStorage.removeItem("theme");
    } catch {
      // The choice still holds for this visit.
    }
  };
  return (
    <section>
      <h2>You</h2>
      {me.isGuest ? (
        <>
          <p>You are here as a guest. Create an account to keep your work and to log in from other devices. Demo workspaces of guests are deleted after 7 days.</p>
          <AccountForm mode="upgrade" initialName={me.name === "Guest" ? "" : me.name} onDone={() => { toast("Your account is ready."); onChanged(); }} />
        </>
      ) : <p>Logged in as {me.email}.</p>}
      {!me.isGuest && <Security />}
      <form key={me.name} className="row" onSubmit={(e) => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name"));
        void attempt(() => api.rename(name)).then((ok) => { if (ok) { toast("Name saved."); onChanged(); } });
      }}>
        <label className="grow">Your name <input name="name" defaultValue={me.name} maxLength={60} required /></label>
        <button type="submit" className="button quiet-button">Save name</button>
      </form>
      <div className="row">
        <label>Theme
          <select value={theme} onChange={(e) => pickTheme(e.target.value)}>
            <option value="">Same as device</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </label>
        <button type="button" className="button quiet-button" onClick={() => {
          if (me.isGuest && !confirm("Guests cannot log in again. If you log out now, you lose this workspace. Log out?")) return;
          void attempt(api.logout).then((ok) => {
            if (!ok) return;
            navigate("/");
            void forgetEverything();
          });
        }}>Log out</button>
      </div>
    </section>
  );
}

function Security() {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<"password" | "delete" | null>(null);
  const toggle = (part: "password" | "delete") => setOpen(open === part ? null : part);
  return (
    <>
      <div className="row">
        <button type="button" className="button quiet-button" aria-expanded={open === "password"} onClick={() => toggle("password")}>Change password</button>
        <button type="button" className="button quiet-button" onClick={() => attempt(api.signOutOthers).then((ok) => ok && toast("Every other device is logged out."))}>Log out other devices</button>
        <button type="button" className="text-button danger" aria-expanded={open === "delete"} onClick={() => toggle("delete")}>Delete account</button>
      </div>
      {open === "password" && (
        <form className="account-form" onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void attempt(() => api.changePassword(String(form.get("current")), String(form.get("password")))).then((ok) => {
            if (!ok) return;
            setOpen(null);
            toast("Password changed. Other devices are logged out.");
          });
        }}>
          <label>Current password <input name="current" type="password" autoComplete="current-password" required autoFocus /></label>
          <label>New password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /><small>At least 10 characters.</small></label>
          <button type="submit" className="button">Change password</button>
        </form>
      )}
      {open === "delete" && (
        <form className="account-form" onSubmit={(e) => {
          e.preventDefault();
          const current = String(new FormData(e.currentTarget).get("current"));
          void attempt(() => api.deleteAccount(current)).then((ok) => { if (ok) { void forgetEverything(); toast("Your account is deleted."); navigate("/"); } });
        }}>
          <p>This deletes your account and every workspace only you use. Your pages and comments in other people's workspaces stay, without your name. It cannot be undone.</p>
          <label>Current password <input name="current" type="password" autoComplete="current-password" required autoFocus /></label>
          <button type="submit" className="button danger-button">Delete my account</button>
        </form>
      )}
    </>
  );
}

function WorkspaceSettings({ onChanged }: { onChanged: () => void }) {
  const { id, name, you } = useWorkspace();
  const canManage = useCan("manage");
  const [, navigate] = useLocation();
  return (
    <section>
      <h2>Workspace</h2>
      {canManage && (
        <form key={name} className="row" onSubmit={(e) => {
          e.preventDefault();
          const next = String(new FormData(e.currentTarget).get("name"));
          void attempt(() => api.renameWorkspace(id, next)).then((ok) => { if (ok) { toast("Workspace renamed."); onChanged(); } });
        }}>
          <label className="grow">Workspace name <input name="name" defaultValue={name} maxLength={60} required /></label>
          <button type="submit" className="button quiet-button">Rename</button>
        </form>
      )}
      <div className="row">
        <button type="button" className="text-button danger" onClick={() => {
          if (confirm("Leave this workspace? You need a new invite to come back.")) void attempt(() => api.removeMember(id, you));
        }}>Leave workspace</button>
        {canManage && (
          <button type="button" className="text-button danger" onClick={() => {
            if (prompt(`This deletes every page, board and comment for everyone. Type the workspace name to confirm: ${name}`) !== name) return;
            void attempt(() => api.deleteWorkspace(id)).then((ok) => ok && navigate("/"));
          }}>Delete workspace</button>
        )}
      </div>
    </section>
  );
}
