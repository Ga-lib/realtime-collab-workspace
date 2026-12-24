import { Check, ChevronRight, ChevronsUpDown, Columns3, FileText, MoreHorizontal, Plus, Search, Settings, Trash2, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import type { Page } from "../../shared/model";
import { byPos, posAt } from "../../shared/order";
import { TEMPLATE_INFO, TEMPLATES, type Template } from "../../shared/templates";
import { api, newId } from "../api";
import { Menu } from "../ui/controls";
import { AvatarStack, Mark } from "../ui/people";
import { toast } from "../ui/toast";
import { needsConnection, send, useCan, useWorkspace } from "./store";
import type { Account } from "./Workspace";

interface Props {
  account: Account;
  onSearch: () => void;
  onClose: () => void;
}

export function Sidebar({ account, onSearch, onClose }: Props) {
  const id = useWorkspace((s) => s.id);
  const pages = useWorkspace((s) => s.tables.page);
  const boards = useWorkspace((s) => s.tables.board);
  const canEdit = useCan("edit");
  const [, navigate] = useLocation();
  const [showBin, setShowBin] = useState(false);

  const { children, bin } = useMemo(() => {
    const byParent = new Map<string | null, Page[]>();
    const deleted: Page[] = [];
    for (const page of Object.values(pages).sort(byPos)) {
      if (page.deletedAt) deleted.push(page);
      else byParent.set(page.parentId, [...(byParent.get(page.parentId) ?? []), page]);
    }
    return { children: byParent, bin: deleted };
  }, [pages]);
  const boardList = Object.values(boards).sort(byPos);

  const addPage = (parentId: string | null, template?: Template) => {
    if (template && needsConnection()) return;
    const pageId = newId();
    const siblings = children.get(parentId) ?? [];
    const open = () => navigate(`/w/${id}/p/${pageId}`);
    // Online, wait for the server, because the live document needs the page to exist.
    const accepted = send({ type: "page.create", id: pageId, parentId, title: template ? TEMPLATE_INFO[template].title : "", pos: posAt(siblings, siblings.length), template });
    if (useWorkspace.getState().status === "offline") open();
    else void accepted.then((ok) => ok && open());
  };
  const addBoard = () => {
    if (needsConnection()) return;
    const boardId = newId();
    void send({ type: "board.create", id: boardId, title: "New board", pos: posAt(boardList, boardList.length) }).then((ok) => ok && navigate(`/w/${id}/b/${boardId}`));
  };

  return (
    <nav className="sidebar" aria-label="Workspace">
      <div className="sidebar-top">
        <Switcher account={account} />
        <button type="button" className="icon-button nav-button" aria-label="Close navigation" onClick={onClose}><X size={20} /></button>
      </div>
      <button type="button" className="search-button" onClick={onSearch}><Search size={16} aria-hidden /> Search <kbd>Ctrl K</kbd></button>

      <Section title="Pages" action={canEdit && (
        <Menu label="Add a page" icon={<Plus size={16} />}>
          {(close) => (
            <>
              <button type="button" onClick={() => { addPage(null); close(); }}>Blank page</button>
              {TEMPLATES.map((t) => <button key={t} type="button" onClick={() => { addPage(null, t); close(); }}>{TEMPLATE_INFO[t].name}</button>)}
            </>
          )}
        </Menu>
      )}>
        {(children.get(null) ?? []).map((p) => <PageItem key={p.id} page={p} tree={children} onAdd={addPage} />)}
        {!children.get(null) && <li className="quiet">No pages yet.</li>}
      </Section>

      <Section title="Boards" action={canEdit && <button type="button" className="icon-button" aria-label="Add a board" title="Add a board" onClick={addBoard}><Plus size={16} /></button>}>
        {boardList.map((b) => (
          <Item key={b.id} href={`/w/${id}/b/${b.id}`} at={`b/${b.id}`} icon={<Columns3 size={16} aria-hidden />} title={b.title}>
            {canEdit && (
              <Menu label={`Actions for ${b.title}`} icon={<MoreHorizontal size={16} />}>
                {(close) => (
                  <button type="button" className="danger" onClick={() => {
                    if (confirm(`Delete the board "${b.title}" with all its cards? This cannot be undone.`)) void send({ type: "board.delete", id: b.id });
                    close();
                  }}>Delete board</button>
                )}
              </Menu>
            )}
          </Item>
        ))}
        {boardList.length === 0 && <li className="quiet">No boards yet.</li>}
      </Section>

      <div className="sidebar-foot">
        {bin.length > 0 && (
          <>
            <button type="button" className="nav-row" aria-expanded={showBin} onClick={() => setShowBin(!showBin)}><Trash2 size={16} aria-hidden /> Bin <span className="count">{bin.length}</span></button>
            {showBin && <ul>{bin.map((p) => <Item key={p.id} href={`/w/${id}/p/${p.id}`} at="" icon={<FileText size={16} aria-hidden />} title={p.title || "Untitled"} />)}</ul>}
          </>
        )}
        <Link href={`/w/${id}/settings`} className="nav-row"><Settings size={16} aria-hidden /> People and settings</Link>
      </div>
    </nav>
  );
}

function Section({ title, action, children }: { title: string; action: ReactNode; children: ReactNode }) {
  return (
    <section>
      <header><h2>{title}</h2>{action}</header>
      <ul>{children}</ul>
    </section>
  );
}

interface ItemProps {
  href: string;
  at: string;
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  below?: ReactNode;
}

function Item({ href, at, icon, title, children, below }: ItemProps) {
  const [path] = useLocation();
  return (
    <li>
      <div className="nav-item" data-current={path === href || undefined}>
        {icon}
        <Link href={href} aria-current={path === href ? "page" : undefined}>{title}</Link>
        <Visitors at={at} />
        {children}
      </div>
      {below}
    </li>
  );
}

function Visitors({ at }: { at: string }) {
  const presence = useWorkspace((s) => s.presence);
  const members = useWorkspace((s) => s.tables.member);
  const you = useWorkspace((s) => s.you);
  const ids = new Set(presence.filter((p) => p.at === at && p.userId !== you).map((p) => p.userId));
  return <AvatarStack people={[...ids].flatMap((i) => members[i] ?? [])} max={2} size={18} />;
}

function PageItem({ page, tree, onAdd }: { page: Page; tree: Map<string | null, Page[]>; onAdd: (parent: string) => void }) {
  const id = useWorkspace((s) => s.id);
  const canEdit = useCan("edit");
  const kids = tree.get(page.id) ?? [];
  const [open, setOpen] = useState(true);
  const title = page.title || "Untitled";
  return (
    <Item
      href={`/w/${id}/p/${page.id}`}
      at={`p/${page.id}`}
      title={title}
      icon={kids.length > 0
        ? <button type="button" className="twist" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} pages inside ${title}`} onClick={() => setOpen(!open)}><ChevronRight size={16} /></button>
        : <FileText size={16} aria-hidden />}
      below={kids.length > 0 && open && <ul>{kids.map((k) => <PageItem key={k.id} page={k} tree={tree} onAdd={onAdd} />)}</ul>}
    >
      {canEdit && (
        <Menu label={`Actions for ${title}`} icon={<MoreHorizontal size={16} />}>
          {(close) => (
            <>
              <button type="button" onClick={() => { onAdd(page.id); close(); }}>Add a page inside</button>
              <MoveMenu page={page} tree={tree} onDone={close} />
              <button type="button" className="danger" onClick={() => {
                void send({ type: "page.delete", id: page.id });
                toast("Moved to the bin. You can restore it from there.");
                close();
              }}>Move to bin</button>
            </>
          )}
        </Menu>
      )}
    </Item>
  );
}

function MoveMenu({ page, tree, onDone }: { page: Page; tree: Map<string | null, Page[]>; onDone: () => void }) {
  const siblings = (tree.get(page.parentId) ?? []);
  const at = siblings.findIndex((s) => s.id === page.id);
  const rest = siblings.filter((s) => s.id !== page.id);
  const place = (index: number) => {
    void send({ type: "page.update", id: page.id, patch: { pos: posAt(rest, index) } });
    onDone();
  };
  const options: { id: string; label: string }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const p of tree.get(parent) ?? []) {
      if (p.id === page.id) continue;
      options.push({ id: p.id, label: `${"\u2003".repeat(depth)}${p.title || "Untitled"}` });
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  return (
    <>
      <button type="button" disabled={at <= 0} onClick={() => place(at - 1)}>Move up</button>
      <button type="button" disabled={at === siblings.length - 1} onClick={() => place(at + 1)}>Move down</button>
      <label>Inside
        <select value={page.parentId ?? ""} onChange={(e) => {
          const parentId = e.target.value || null;
          const there = tree.get(parentId) ?? [];
          void send({ type: "page.update", id: page.id, patch: { parentId, pos: posAt(there, there.length) } });
          onDone();
        }}>
          <option value="">No page (top level)</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
    </>
  );
}

function Switcher({ account }: { account: Account }) {
  const id = useWorkspace((s) => s.id);
  const name = useWorkspace((s) => s.name);
  const [, navigate] = useLocation();
  return (
    <Menu label={`${name}, switch workspace`} className="switcher" icon={<><Mark /> <strong>{name}</strong> <ChevronsUpDown size={14} aria-hidden /></>}>
      {(close) => (
        <>
          {account.workspaces.map((w) => (
            <button key={w.id} type="button" onClick={() => { navigate(`/w/${w.id}`); close(); }}>
              <span className="tick">{w.id === id && <Check size={16} aria-label="Current" />}</span> {w.id === id ? name : w.name}
            </button>
          ))}
          <hr />
          <button type="button" onClick={async () => {
            close();
            const title = prompt("Name of the new workspace")?.trim();
            if (!title) return;
            try {
              navigate(`/w/${(await api.createWorkspace(title)).workspaceId}`);
            } catch (error) {
              toast((error as Error).message);
            }
          }}><span className="tick"><Plus size={16} aria-hidden /></span> New workspace</button>
        </>
      )}
    </Menu>
  );
}
