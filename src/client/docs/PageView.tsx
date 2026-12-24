import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { ChevronRight, MessageSquare, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import type { Anchor, Page } from "../../shared/model";
import { memberNow, send, useCan, useWorkspace } from "../app/store";
import { Discussion, type NewThread } from "../app/Discussion";
import type { LinkStatus } from "../socket";
import { DraftField, timeAgo } from "../ui/controls";
import { AvatarStack } from "../ui/people";
import { anchorForSelection, CommentAnchors, scrollToThread, showThreads } from "./anchors";
import { editorExtensions } from "./extensions";
import { DocumentLink } from "./link";
import { SlashCommands } from "./slash";
import { Toolbar } from "./Toolbar";

export function PageView({ page }: { page: Page }) {
  const workspaceId = useWorkspace((s) => s.id);
  const canEdit = useCan("edit") && !page.deletedAt;
  const [link, setLink] = useState<DocumentLink | null>(null);
  const [synced, setSynced] = useState(false);
  const [status, setStatus] = useState<LinkStatus>("connecting");
  const [showComments, setShowComments] = useState(() => innerWidth > 1180);
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState<NewThread | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);

  useEffect(() => {
    const opened = new DocumentLink(workspaceId, page.id, { synced: () => setSynced(true), status: setStatus });
    setLink(opened);
    return () => opened.close();
  }, [workspaceId, page.id]);

  const open = (id: string) => {
    setActive(id);
    setShowComments(true);
  };

  const all = useWorkspace((s) => s.tables.comment);
  const threads = useMemo(
    () => Object.values(all).filter((c) => c.targetId === page.id && !c.threadId && !c.resolvedAt && c.anchor).map((c) => ({ id: c.id, anchor: c.anchor as Anchor })),
    [all, page.id],
  );
  const threadKey = threads.map((t) => t.id).join();
  useEffect(() => {
    if (editor && !editor.isDestroyed) showThreads(editor, draft?.anchor ? [...threads, { id: "draft", anchor: draft.anchor }] : threads, draft ? "draft" : active);
  }, [editor, threadKey, active, draft]);

  const comment = () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    setDraft({ anchor: anchorForSelection(editor), quote: editor.state.doc.textBetween(from, to, " ").slice(0, 300) });
    setShowComments(true);
  };

  const count = useMemo(() => Object.values(all).filter((c) => c.targetId === page.id && !c.threadId && !c.resolvedAt).length, [all, page.id]);

  return (
    <div className="page-layout">
      <article className="page">
        <div className="page-bar">
          <Crumbs page={page} />
          <Here at={`p/${page.id}`} />
          <button type="button" className="text-button" aria-expanded={showComments} onClick={() => setShowComments(!showComments)}>
            <MessageSquare size={16} aria-hidden /> {count === 0 ? "Comments" : `${count} open`}
          </button>
        </div>
        {page.deletedAt && <BinNotice page={page} />}
        <div className="sheet">
          <DraftField
            key={page.id}
            className="page-title"
            label="Page title"
            placeholder="Untitled"
            maxLength={200}
            value={page.title}
            disabled={!canEdit}
            autoFocus={canEdit && page.title === ""}
            onSave={(title) => send({ type: "page.update", id: page.id, patch: { title } })}
          />
          {link && synced ? (
            <Document link={link} canEdit={canEdit} onOpenThread={open} onReady={setEditor} onComment={comment} />
          ) : (
            <p className="quiet" role="status">{status === "offline" ? "No connection. This page opens as soon as you are back online." : "Opening the page…"}</p>
          )}
          <p className="page-foot">
            Edited {timeAgo(page.updatedAt)}{synced && status === "offline" && ". You are offline. Keep writing: your edits merge when you reconnect."}
          </p>
        </div>
      </article>
      {showComments && (
        <aside className="side-panel" aria-label="Comments on this page">
          <header>
            <h2>Comments</h2>
            <button type="button" className="icon-button" aria-label="Close comments" onClick={() => setShowComments(false)}>
              <X size={18} />
            </button>
          </header>
          <Discussion
            targetType="page"
            targetId={page.id}
            draft={draft}
            onDraftDone={() => setDraft(null)}
            active={active}
            onActivate={(thread) => {
              setActive(thread.id);
              if (editor && thread.anchor) scrollToThread(editor, thread.anchor);
            }}
          />
        </aside>
      )}
    </div>
  );
}

interface DocumentProps {
  link: DocumentLink;
  canEdit: boolean;
  onOpenThread: (id: string) => void;
  onReady: (editor: Editor) => void;
  onComment: () => void;
}

function Document({ link, canEdit, onOpenThread, onReady, onComment }: DocumentProps) {
  const canComment = useCan("comment");
  const openThread = useRef(onOpenThread);
  openThread.current = onOpenThread;
  const editor = useEditor(
    {
      extensions: [
        ...editorExtensions({
          doc: link.doc, awareness: link.awareness, you: memberNow(useWorkspace.getState().you), personFor: memberNow,
          placeholder: canEdit ? "Write something, or press / for blocks" : "This page is empty",
        }),
        SlashCommands,
        CommentAnchors.configure({ onOpen: (id) => openThread.current(id) }),
      ],
      editable: canEdit,
      editorProps: { attributes: { class: "prose", "aria-label": "Page text", spellcheck: "true" } },
    },
    [link],
  );
  useEffect(() => {
    if (editor) onReady(editor);
  }, [editor]);
  useEffect(() => {
    editor?.setEditable(canEdit, false);
  }, [editor, canEdit]);
  if (!editor) return null;
  return (
    <>
      <EditorContent editor={editor} />
      <Toolbar editor={editor} canEdit={canEdit} canComment={canComment} onComment={onComment} />
    </>
  );
}

function Crumbs({ page }: { page: Page }) {
  const pages = useWorkspace((s) => s.tables.page);
  const workspaceId = useWorkspace((s) => s.id);
  const trail: Page[] = [];
  for (let at = page.parentId; at && pages[at] && trail.length < 10; at = pages[at]!.parentId) trail.unshift(pages[at]!);
  return (
    <nav className="crumbs" aria-label="Parent pages">
      {trail.map((p) => (
        <span key={p.id}>
          <Link href={`/w/${workspaceId}/p/${p.id}`}>{p.title || "Untitled"}</Link>
          <ChevronRight size={14} aria-hidden />
        </span>
      ))}
    </nav>
  );
}

/** The other people looking at the same thing right now. */
export function Here({ at }: { at: string }) {
  const presence = useWorkspace((s) => s.presence);
  const members = useWorkspace((s) => s.tables.member);
  const you = useWorkspace((s) => s.you);
  const ids = new Set(presence.filter((p) => p.at === at && p.userId !== you).map((p) => p.userId));
  return <AvatarStack people={[...ids].flatMap((id) => members[id] ?? [])} />;
}

function BinNotice({ page }: { page: Page }) {
  const canEdit = useCan("edit");
  const workspaceId = useWorkspace((s) => s.id);
  const [, navigate] = useLocation();
  return (
    <div className="notice">
      <p>This page is in the bin.</p>
      {canEdit && (
        <>
          <button type="button" className="button small" onClick={() => send({ type: "page.restore", id: page.id })}>Restore</button>
          <button
            type="button"
            className="text-button danger"
            onClick={() => {
              if (!confirm("Delete this page forever? Its text and comments cannot be recovered.")) return;
              void send({ type: "page.purge", id: page.id });
              navigate(`/w/${workspaceId}`);
            }}
          >
            <Trash2 size={16} aria-hidden /> Delete forever
          </button>
        </>
      )}
    </div>
  );
}
