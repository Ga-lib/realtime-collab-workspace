import { Check, MoreHorizontal, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Anchor, Comment } from "../../shared/model";
import { newId } from "../api";
import { Menu, timeAgo } from "../ui/controls";
import { Avatar } from "../ui/people";
import { send, useCan, useMember, useWorkspace } from "./store";

export interface NewThread {
  anchor: Anchor | null;
  quote: string;
}

interface Props {
  targetType: "page" | "card";
  targetId: string;
  draft?: NewThread | null;
  onDraftDone?: () => void;
  active?: string | null;
  onActivate?: (thread: Comment) => void;
}

export function Discussion({ targetType, targetId, draft, onDraftDone, active, onActivate }: Props) {
  const canComment = useCan("comment");
  const all = useWorkspace((s) => s.tables.comment);
  const [resolved, setResolved] = useState(false);
  const { threads, replies, resolvedCount } = useMemo(() => {
    const mine = Object.values(all).filter((c) => c.targetId === targetId).sort((a, b) => a.createdAt - b.createdAt);
    const byThread = new Map<string, Comment[]>();
    for (const c of mine) if (c.threadId) byThread.set(c.threadId, [...(byThread.get(c.threadId) ?? []), c]);
    const top = mine.filter((c) => !c.threadId);
    return { threads: top, replies: byThread, resolvedCount: top.filter((c) => c.resolvedAt).length };
  }, [all, targetId]);
  const shown = threads.filter((t) => (resolved ? t.resolvedAt : !t.resolvedAt));

  const post = (body: string, mentions: string[], threadId: string | null) => {
    void send({
      type: "comment.create", id: newId(), targetType, targetId, threadId, body, mentions,
      anchor: threadId ? null : (draft?.anchor ?? null), quote: threadId ? null : (draft?.quote ?? null),
    });
    if (!threadId) {
      setResolved(false);
      onDraftDone?.();
    }
  };

  return (
    <div className="discussion">
      {canComment && (
        <Composer
          key={draft ? "draft" : "new"}
          label="Add a comment"
          quote={draft?.quote}
          autoFocus={Boolean(draft)}
          onCancel={draft ? onDraftDone : undefined}
          onPost={(body, mentions) => post(body, mentions, null)}
        />
      )}
      {resolvedCount > 0 && (
        <button type="button" className="text-button" onClick={() => setResolved(!resolved)}>
          {resolved ? "Show open comments" : `Show ${resolvedCount} resolved`}
        </button>
      )}
      {shown.length === 0 && !draft && (
        <p className="quiet">
          {targetType === "page" && canComment ? "No comments yet. Select some text on the page to comment on it." : "No comments yet."}
        </p>
      )}
      {shown.map((thread) => (
        <Thread key={thread.id} thread={thread} replies={replies.get(thread.id) ?? []} active={active === thread.id} onActivate={onActivate} onReply={(b, m) => post(b, m, thread.id)} />
      ))}
    </div>
  );
}

interface ThreadProps {
  thread: Comment;
  replies: Comment[];
  active: boolean;
  onActivate?: (thread: Comment) => void;
  onReply: (body: string, mentions: string[]) => void;
}

function Thread({ thread, replies, active, onActivate, onReply }: ThreadProps) {
  const canComment = useCan("comment");
  const [replying, setReplying] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);
  return (
    <section ref={ref} className="thread" data-active={active || undefined}>
      {thread.quote && (
        <button type="button" className="quote" onClick={() => onActivate?.(thread)} title="Show in the page">
          {thread.quote}
        </button>
      )}
      <Entry comment={thread} />
      {replies.map((r) => <Entry key={r.id} comment={r} />)}
      {canComment && (
        <div className="thread-actions">
          {replying ? (
            <Composer label="Reply" autoFocus onCancel={() => setReplying(false)} onPost={(b, m) => { onReply(b, m); setReplying(false); }} />
          ) : (
            <>
              <button type="button" className="text-button" onClick={() => setReplying(true)}>Reply</button>
              <button type="button" className="text-button" onClick={() => send({ type: "comment.resolve", id: thread.id, resolved: !thread.resolvedAt })}>
                {thread.resolvedAt ? <><RotateCcw size={14} aria-hidden /> Reopen</> : <><Check size={14} aria-hidden /> Resolve</>}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Entry({ comment }: { comment: Comment }) {
  const author = useMember(comment.authorId);
  const you = useWorkspace((s) => s.you);
  const canManage = useCan("manage");
  const [editing, setEditing] = useState(false);
  const mine = comment.authorId === you;
  return (
    <div className="entry">
      <Avatar person={author} label={false} />
      <div>
        <p className="entry-head">
          <strong>{author.name}</strong>
          <time dateTime={new Date(comment.createdAt).toISOString()}>{timeAgo(comment.createdAt)}{comment.editedAt && ", edited"}</time>
        </p>
        {editing ? (
          <Composer label="Edit comment" action="Save" autoFocus initial={comment.body} onCancel={() => setEditing(false)}
            onPost={(body) => { void send({ type: "comment.update", id: comment.id, body }); setEditing(false); }} />
        ) : (
          <p className="entry-body"><WithMentions body={comment.body} mentions={comment.mentions} /></p>
        )}
      </div>
      {(mine || canManage) && !editing && (
        <Menu label="Comment actions" icon={<MoreHorizontal size={16} />}>
          {(close) => (
            <>
              {mine && <button type="button" onClick={() => { setEditing(true); close(); }}>Edit</button>}
              <button type="button" className="danger" onClick={() => { void send({ type: "comment.delete", id: comment.id }); close(); }}>
                {comment.threadId ? "Delete" : "Delete thread"}
              </button>
            </>
          )}
        </Menu>
      )}
    </div>
  );
}

function WithMentions({ body, mentions }: { body: string; mentions: string[] }) {
  const members = useWorkspace((s) => s.tables.member);
  const names = mentions.flatMap((id) => (members[id] ? [`@${members[id].name}`] : [])).sort((a, b) => b.length - a.length);
  if (names.length === 0) return body;
  const pattern = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return body.split(pattern).map((part, i) => (i % 2 ? <mark key={i} className="mention">{part}</mark> : part));
}

interface ComposerProps {
  label: string;
  action?: string;
  quote?: string;
  initial?: string;
  autoFocus?: boolean;
  onPost: (body: string, mentions: string[]) => void;
  onCancel?: () => void;
}

function Composer({ label, action, quote, initial = "", autoFocus, onPost, onCancel }: ComposerProps) {
  const members = useWorkspace((s) => s.tables.member);
  const you = useWorkspace((s) => s.you);
  const [body, setBody] = useState(initial);
  const [asking, setAsking] = useState<string | null>(null);
  const [picked, setPicked] = useState(0);
  const chosen = useRef(new Set<string>());
  const field = useRef<HTMLTextAreaElement>(null);

  const matches = asking === null ? [] : Object.values(members).filter((m) => m.id !== you && m.name.toLowerCase().includes(asking.toLowerCase())).slice(0, 6);

  const typed = () => {
    const el = field.current!;
    setBody(el.value);
    const before = el.value.slice(0, el.selectionStart);
    setAsking(before.match(/(?:^|\s)@([^\s@]*)$/)?.[1] ?? null);
    setPicked(0);
  };
  const mention = (id: string, name: string) => {
    const el = field.current!;
    const end = el.selectionStart;
    const start = el.value.lastIndexOf("@", end - 1);
    chosen.current.add(id);
    const next = `${el.value.slice(0, start)}@${name} ${el.value.slice(end)}`;
    setBody(next);
    setAsking(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + name.length + 2, start + name.length + 2);
    });
  };
  const post = () => {
    if (!body.trim()) return;
    onPost(body.trim(), [...chosen.current].filter((id) => members[id] && body.includes(`@${members[id].name}`)));
    chosen.current.clear();
    setBody("");
  };

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); post(); }}>
      {quote && <p className="quote">{quote}</p>}
      <textarea
        ref={field}
        aria-label={label}
        placeholder={`${label}. Type @ to mention someone.`}
        rows={body.includes("\n") || body.length > 60 ? 4 : 2}
        maxLength={4000}
        value={body}
        autoFocus={autoFocus}
        onChange={typed}
        onKeyDown={(e) => {
          const match = matches[picked];
          if (match && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); mention(match.id, match.name); }
          else if (match && e.key === "ArrowDown") { e.preventDefault(); setPicked((picked + 1) % matches.length); }
          else if (match && e.key === "ArrowUp") { e.preventDefault(); setPicked((picked + matches.length - 1) % matches.length); }
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); post(); }
          else if (e.key === "Escape" && (asking !== null || onCancel)) { e.preventDefault(); e.stopPropagation(); if (asking !== null) setAsking(null); else onCancel?.(); }
        }}
      />
      {matches.length > 0 && (
        <div className="mention-list" role="listbox" aria-label="People">
          {matches.map((m, i) => (
            <button key={m.id} type="button" role="option" aria-selected={i === picked} onMouseDown={(e) => { e.preventDefault(); mention(m.id, m.name); }}>
              <Avatar person={m} size={20} label={false} /> {m.name}
            </button>
          ))}
        </div>
      )}
      {(body.trim() || onCancel) && (
        <div className="row">
          <button type="submit" className="button small" disabled={!body.trim()}>{action ?? (label === "Reply" ? "Reply" : "Comment")}</button>
          {onCancel && <button type="button" className="text-button" onClick={onCancel}>Cancel</button>}
        </div>
      )}
    </form>
  );
}
