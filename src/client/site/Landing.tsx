import { Check, Minus } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { can, ROLES, type Action } from "../../shared/roles";
import { api } from "../api";
import { loadAccount } from "../offline";
import { Mark } from "../ui/people";
import { toast } from "../ui/toast";

const LiveDemo = lazy(() => import("./LiveDemo"));
const SOURCE = "https://github.com/Ga-lib/realtime-collab-workspace";

const ABILITIES: [string, Action][] = [
  ["Read pages, boards and comments", "read"],
  ["Comment, reply and mention people", "comment"],
  ["Write pages and move cards", "edit"],
  ["Invite people and change roles", "manage"],
];

export function Landing() {
  const [, navigate] = useLocation();
  const [home, setHome] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    document.title = "Boithok: write and plan together, live";
    loadAccount().then(({ workspaces }) => setHome(workspaces[0]?.id ?? null), () => setHome(null));
  }, []);

  const tryDemo = async () => {
    setStarting(true);
    try {
      navigate(`/w/${(await api.demo()).workspaceId}`);
    } catch (error) {
      toast((error as Error).message);
      setStarting(false);
    }
  };

  return (
    <div className="landing">
      <header>
        <Link href="/" className="brand"><Mark size={28} /> Boithok</Link>
        <nav aria-label="Account">
          {home ? <Link href={`/w/${home}`} className="button small">Open your workspace</Link> : (
            <><Link href="/login">Log in</Link><Link href="/signup">Create an account</Link></>
          )}
        </nav>
      </header>
      <main>
        <div className="hero">
          <h1>Sit down at the same page.</h1>
          <div>
            <p>Boithok is a shared workspace for documents and task boards. Everyone sees each change as it happens, and work done offline merges when you reconnect.</p>
            <button type="button" className="button large" disabled={starting} onClick={tryDemo}>{starting ? "Setting up your workspace…" : "Try the demo"}</button>
            <small>No sign-up. You get your own workspace with sample content.</small>
          </div>
        </div>
        <Suspense fallback={<div className="live-demo-space" />}><LiveDemo /></Suspense>
        <section className="roles" aria-labelledby="roles-title">
          <div>
            <h2 id="roles-title">Each person gets the right amount of access</h2>
            <p>Send a link that lets people edit, comment or only read. Change someone's role and it applies at once, even on a page they already have open.</p>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><td />{ROLES.map((r) => <th key={r} scope="col">{r[0]!.toUpperCase() + r.slice(1)}</th>)}</tr></thead>
              <tbody>
                {ABILITIES.map(([text, action]) => (
                  <tr key={action}>
                    <th scope="row">{text}</th>
                    {ROLES.map((r) => <td key={r}>{can(r, action) ? <Check size={18} aria-label="Yes" /> : <Minus size={18} aria-label="No" />}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
      <footer>
        <p><span lang="bn">বৈঠক</span> (boithok) is the Bangla word for people sitting down together to talk something through.</p>
        <p><a href={SOURCE}>Source code on GitHub</a></p>
      </footer>
    </div>
  );
}
