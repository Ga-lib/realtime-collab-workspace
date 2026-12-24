import { Bell, Menu as MenuIcon, WifiOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, Redirect, Route, Switch, useLocation } from "wouter";
import type { Me, Notification, WorkspaceSummary } from "../../shared/model";
import { byPos } from "../../shared/order";
import { api, ApiError } from "../api";
import { BoardView } from "../boards/BoardView";
import { PageView } from "../docs/PageView";
import { Menu, timeAgo } from "../ui/controls";
import { Avatar, AvatarStack } from "../ui/people";
import { SearchDialog } from "./SearchDialog";
import { SettingsView } from "./SettingsView";
import { Sidebar } from "./Sidebar";
import { goTo, openWorkspace, send, useMember, useWorkspace } from "./store";

export interface Account {
  me: Me;
  workspaces: WorkspaceSummary[];
}

export default function Workspace({ id }: { id: string }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [path, navigate] = useLocation();
  const ready = useWorkspace((s) => s.ready && s.id === id);
  const status = useWorkspace((s) => s.status);
  const name = useWorkspace((s) => s.name);
  const unsent = useWorkspace((s) => s.unsent);

  const loadAccount = async () => {
    try {
      const loaded = await api.me();
      if (!loaded.workspaces.some((w) => w.id === id)) return setProblem("This workspace does not exist, or you are not a member.");
      setAccount(loaded);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) navigate("/login", { replace: true });
      else setProblem((error as Error).message);
    }
  };

  useEffect(() => void loadAccount(), [id]);
  useEffect(() => (account ? openWorkspace(id) : undefined), [id, account !== null]);

  const inside = path.split("/").slice(3).join("/");
  useEffect(() => {
    goTo(inside);
    setNavOpen(false);
  }, [inside]);

  useEffect(() => {
    if (name) document.title = `${name}, Boithok`;
  }, [name]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    if (unsent === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [unsent > 0]);

  if (problem) return <Ended title={problem} />;
  if (status === "removed") return <Ended title="You are no longer a member of this workspace." />;
  if (status === "deleted") return <Ended title="This workspace was deleted." />;
  if (!account || !ready) {
    return <p className="screen-note" role="status">{status === "offline" ? "No connection. Trying again…" : "Opening the workspace…"}</p>;
  }

  return (
    <div className="shell" data-nav={navOpen || undefined}>
      <Sidebar account={account} onSearch={() => setSearching(true)} onClose={() => setNavOpen(false)} />
      <div className="scrim" onClick={() => setNavOpen(false)} />
      <div className="main">
        <header className="topbar">
          <button type="button" className="icon-button nav-button" aria-label="Open navigation" onClick={() => setNavOpen(true)}><MenuIcon size={20} /></button>
          {status !== "live" && (
            <p className="offline" role="status">
              <WifiOff size={15} aria-hidden /> Offline{unsent > 0 && `, ${unsent} ${unsent === 1 ? "change" : "changes"} waiting`}
            </p>
          )}
          <span className="spacer" />
          <Online />
          <Link href={`/w/${id}/settings`} className="button small">Invite</Link>
          <Notifications />
        </header>
        <main>
          <Switch>
            <Route path="/w/:id/p/:page">{({ page }) => <PageRoute id={page} />}</Route>
            <Route path="/w/:id/b/:board">{({ board }) => <BoardRoute id={board} />}</Route>
            <Route path="/w/:id/settings"><SettingsView account={account} onChanged={loadAccount} /></Route>
            <Route><Home /></Route>
          </Switch>
        </main>
      </div>
      {searching && <SearchDialog onClose={() => setSearching(false)} />}
    </div>
  );
}

function PageRoute({ id }: { id: string }) {
  const page = useWorkspace((s) => s.tables.page[id]);
  return page ? <PageView key={id} page={page} /> : <Missing what="page" />;
}

function BoardRoute({ id }: { id: string }) {
  const board = useWorkspace((s) => s.tables.board[id]);
  return board ? <BoardView key={id} board={board} /> : <Missing what="board" />;
}

function Missing({ what }: { what: string }) {
  return <p className="empty">This {what} was deleted, or the link is wrong. Choose another one from the list.</p>;
}

function Home() {
  const id = useWorkspace((s) => s.id);
  const pages = useWorkspace((s) => s.tables.page);
  const first = Object.values(pages).filter((p) => !p.deletedAt && !p.parentId).sort(byPos)[0];
  if (first) return <Redirect to={`/w/${id}/p/${first.id}`} replace />;
  return <p className="empty">Nothing here yet. Add the first page or board from the list on the left.</p>;
}

function Online() {
  const presence = useWorkspace((s) => s.presence);
  const members = useWorkspace((s) => s.tables.member);
  const people = [...new Set(presence.map((p) => p.userId))].flatMap((id) => members[id] ?? []);
  return <span className="online" aria-label={`${people.length} online`}><AvatarStack people={people} size={26} /></span>;
}

function Notifications() {
  const all = useWorkspace((s) => s.tables.notification);
  const list = useMemo(() => Object.values(all).sort((a, b) => b.createdAt - a.createdAt), [all]);
  const unread = list.filter((n) => !n.readAt).length;
  return (
    <Menu label={unread ? `Notifications, ${unread} unread` : "Notifications"} icon={<><Bell size={18} />{unread > 0 && <span className="badge">{unread}</span>}</>}>
      {(close) => (
        <div className="notifications">
          <header>
            <h2>Notifications</h2>
            {unread > 0 && <button type="button" className="text-button" onClick={() => send({ type: "notification.read", id: null })}>Mark all as read</button>}
          </header>
          {list.length === 0 && <p className="quiet">You will see mentions, replies and assigned cards here.</p>}
          {list.map((n) => <NotificationItem key={n.id} item={n} onOpen={close} />)}
        </div>
      )}
    </Menu>
  );
}

const SAID: Record<Notification["kind"], string> = { mention: "mentioned you", reply: "commented", assigned: "assigned you a card" };

function NotificationItem({ item, onOpen }: { item: Notification; onOpen: () => void }) {
  const actor = useMember(item.actorId);
  const id = useWorkspace((s) => s.id);
  const boardId = useWorkspace((s) => s.tables.card[item.targetId]?.boardId);
  const [, navigate] = useLocation();
  return (
    <button type="button" className="notification" data-unread={!item.readAt || undefined} onClick={() => {
      if (!item.readAt) void send({ type: "notification.read", id: item.id });
      navigate(item.targetType === "page" ? `/w/${id}/p/${item.targetId}` : `/w/${id}/b/${boardId}?card=${item.targetId}`);
      onOpen();
    }}>
      <Avatar person={actor} label={false} />
      <span><strong>{actor.name}</strong> {SAID[item.kind]} <time>{timeAgo(item.createdAt)}</time><br /><q>{item.preview}</q></span>
    </button>
  );
}

function Ended({ title }: { title: string }) {
  return (
    <div className="centered">
      <h1>{title}</h1>
      <p><Link href="/">Go to the start page</Link></p>
    </div>
  );
}
