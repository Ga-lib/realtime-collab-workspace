import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Eye, MessageSquare, MoreHorizontal, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import type { Board, Card, Column } from "../../shared/model";
import { byPos, posAt } from "../../shared/order";
import { newId } from "../api";
import { send, useCan, useWorkspace } from "../app/store";
import { Here } from "../docs/PageView";
import { DraftField, Menu } from "../ui/controls";
import { Avatar } from "../ui/people";
import { CardDialog } from "./CardDialog";
import { DueDate, PriorityMark } from "./details";

export function BoardView({ board }: { board: Board }) {
  const canEdit = useCan("edit");
  const workspaceId = useWorkspace((s) => s.id);
  const allColumns = useWorkspace((s) => s.tables.column);
  const allCards = useWorkspace((s) => s.tables.card);
  const [, navigate] = useLocation();
  const openId = new URLSearchParams(useSearch()).get("card");
  /** A member ID, "" for every card or "none" for cards without anyone. */
  const [person, setPerson] = useState("");
  const members = useWorkspace((s) => s.tables.member);
  const you = useWorkspace((s) => s.you);
  /** Where the dragged card would land. Everyone else's changes keep arriving during a drag. */
  const [drag, setDrag] = useState<{ id: string; columnId: string; index: number } | null>(null);

  const columns = useMemo(() => Object.values(allColumns).filter((c) => c.boardId === board.id).sort(byPos), [allColumns, board.id]);
  const lists = useMemo(() => {
    const out: Record<string, Card[]> = Object.fromEntries(columns.map((c) => [c.id, []]));
    for (const card of Object.values(allCards).sort(byPos)) {
      if (card.id !== drag?.id && (person === "" || (card.assigneeId ?? "none") === person)) out[card.columnId]?.push(card);
    }
    const dragged = drag && allCards[drag.id];
    if (dragged) out[drag.columnId]?.splice(drag.index, 0, dragged);
    return out;
  }, [columns, allCards, drag, person]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space"] } }),
  );

  const over = ({ active, over: target }: DragOverEvent) => {
    if (!target) return;
    const id = String(active.id);
    const overId = String(target.id);
    if (overId === id) return;
    const columnId = lists[overId] ? overId : Object.keys(lists).find((c) => lists[c]!.some((card) => card.id === overId));
    if (!columnId) return;
    const index = lists[overId] ? lists[overId].filter((c) => c.id !== id).length : lists[columnId]!.findIndex((c) => c.id === overId);
    setDrag((now) => (now?.columnId === columnId && now.index === index ? now : { id, columnId, index }));
  };

  const drop = ({ active }: DragEndEvent) => {
    const card = allCards[String(active.id)];
    if (card && drag) {
      // Work out the position against every card in the column, including ones the filter hides.
      const shown = lists[drag.columnId]!;
      const before = shown[drag.index - 1];
      const full = Object.values(allCards).filter((c) => c.columnId === drag.columnId && c.id !== card.id).sort(byPos);
      const index = before ? full.findIndex((c) => c.id === before.id) + 1 : 0;
      const same = card.columnId === drag.columnId && Object.values(allCards).filter((c) => c.columnId === card.columnId).sort(byPos)[index]?.id === card.id;
      if (!same) void send({ type: "card.update", id: card.id, patch: { columnId: drag.columnId, pos: posAt(full, index) } });
    }
    setDrag(null);
  };

  const title = (id: string | number) => allCards[String(id)]?.title ?? allColumns[String(id)]?.title ?? "";
  const open = (id: string | null) => navigate(`/w/${workspaceId}/b/${board.id}${id ? `?card=${id}` : ""}`);
  const card = openId ? allCards[openId] : undefined;

  return (
    <div className="board-layout">
      <header className="board-bar">
        <DraftField key={board.id} className="board-title" label="Board title" maxLength={80} required value={board.title} disabled={!canEdit}
          onSave={(t) => send({ type: "board.update", id: board.id, patch: { title: t.trim() } })} />
        <Here at={`b/${board.id}`} />
        <label className="filter">Show
          <select value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">All cards</option>
            <option value={you}>My cards</option>
            {Object.values(members).filter((m) => m.id !== you).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            <option value="none">Unassigned</option>
          </select>
        </label>
      </header>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={({ active }) => {
          const c = allCards[String(active.id)];
          if (c) setDrag({ id: c.id, columnId: c.columnId, index: lists[c.columnId]!.findIndex((x) => x.id === c.id) });
        }}
        onDragOver={over}
        onDragEnd={drop}
        onDragCancel={() => setDrag(null)}
        accessibility={{
          screenReaderInstructions: { draggable: "Press space to pick up the card, arrow keys to move it, space to drop it and escape to cancel. Press enter to open it." },
          announcements: {
            onDragStart: ({ active }) => `Picked up ${title(active.id)}.`,
            onDragOver: ({ active, over: o }) => (o ? `${title(active.id)} is over ${title(o.id)}.` : undefined),
            onDragEnd: ({ active }) => `Dropped ${title(active.id)}.`,
            onDragCancel: ({ active }) => `Cancelled moving ${title(active.id)}.`,
          },
        }}
      >
        <div className="columns">
          {columns.map((column, i) => (
            <ColumnView key={column.id} column={column} cards={lists[column.id]!} columns={columns} index={i} onOpen={open} filtered={person !== ""} />
          ))}
          {canEdit && <AddColumn boardId={board.id} columns={columns} />}
        </div>
        <DragOverlay>{drag && allCards[drag.id] && <CardFace card={allCards[drag.id]!} lifted />}</DragOverlay>
      </DndContext>
      {card && card.boardId === board.id && <CardDialog key={card.id} card={card} columns={columns} onClose={() => open(null)} />}
    </div>
  );
}

interface ColumnProps {
  column: Column;
  cards: Card[];
  columns: Column[];
  index: number;
  filtered: boolean;
  onOpen: (id: string) => void;
}

function ColumnView({ column, cards, columns, index, filtered, onOpen }: ColumnProps) {
  const canEdit = useCan("edit");
  const { setNodeRef } = useDroppable({ id: column.id });
  const [adding, setAdding] = useState(false);
  const move = (to: number) => {
    const rest = columns.filter((c) => c.id !== column.id);
    void send({ type: "column.update", id: column.id, patch: { pos: posAt(rest, to) } });
  };
  const add = (title: string) => {
    const all = Object.values(useWorkspace.getState().tables.card).filter((c) => c.columnId === column.id).sort(byPos);
    void send({ type: "card.create", id: newId(), boardId: column.boardId, columnId: column.id, title, pos: posAt(all, all.length) });
  };
  return (
    <section className="column" aria-label={column.title}>
      <header>
        <DraftField className="column-title" label="Column title" maxLength={80} required value={column.title} disabled={!canEdit}
          onSave={(t) => send({ type: "column.update", id: column.id, patch: { title: t.trim() } })} />
        <span className="count" aria-label={`${cards.length} cards`}>{cards.length}</span>
        {canEdit && (
          <Menu label={`Actions for ${column.title}`} icon={<MoreHorizontal size={16} />}>
            {(close) => (
              <>
                <button type="button" disabled={index === 0} onClick={() => { move(index - 1); close(); }}>Move left</button>
                <button type="button" disabled={index === columns.length - 1} onClick={() => { move(index + 1); close(); }}>Move right</button>
                <button type="button" className="danger" onClick={() => {
                  const n = Object.values(useWorkspace.getState().tables.card).filter((c) => c.columnId === column.id).length;
                  if (n === 0 || confirm(`Delete "${column.title}" and its ${n} ${n === 1 ? "card" : "cards"}? This cannot be undone.`)) void send({ type: "column.delete", id: column.id });
                  close();
                }}>Delete column</button>
              </>
            )}
          </Menu>
        )}
      </header>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className="cards">
          {cards.map((card) => <SortableCard key={card.id} card={card} disabled={!canEdit} onOpen={onOpen} />)}
          {cards.length === 0 && !adding && <p className="quiet">{filtered ? "No matching cards." : "No cards."}</p>}
          {adding && <AddCard onAdd={add} onDone={() => setAdding(false)} />}
        </div>
      </SortableContext>
      {canEdit && !adding && (
        <button type="button" className="text-button add" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> Add a card</button>
      )}
    </section>
  );
}

function SortableCard({ card, disabled, onOpen }: { card: Card; disabled: boolean; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.id, disabled });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      role="button"
      aria-disabled={undefined}
      tabIndex={0}
      className="card-slot"
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onClick={() => onOpen(card.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen(card.id);
        else listeners?.onKeyDown?.(e);
      }}
    >
      <CardFace card={card} />
    </div>
  );
}

function CardFace({ card, lifted }: { card: Card; lifted?: boolean }) {
  const assignee = useWorkspace((s) => (card.assigneeId ? s.tables.member[card.assigneeId] : undefined));
  const comments = useWorkspace((s) => s.tables.comment);
  const count = useMemo(() => Object.values(comments).filter((c) => c.targetId === card.id).length, [comments, card.id]);
  return (
    <div className="card" data-lifted={lifted || undefined}>
      <p>{card.title}</p>
      {(card.priority !== "none" || card.dueOn || count > 0 || assignee) && (
        <div className="card-meta">
          <PriorityMark priority={card.priority} />
          {card.dueOn && <DueDate day={card.dueOn} />}
          {count > 0 && <span className="meta" aria-label={`${count} comments`}><MessageSquare size={13} aria-hidden /> {count}</span>}
          {assignee && <Avatar person={assignee} size={22} />}
        </div>
      )}
      <Viewers cardId={card.id} />
    </div>
  );
}

function Viewers({ cardId }: { cardId: string }) {
  const someone = useWorkspace((s) => s.presence.some((p) => p.at === `c/${cardId}` && p.userId !== s.you));
  return someone && <span className="meta"><Eye size={13} aria-hidden /> Open now by <Here at={`c/${cardId}`} /></span>;
}

function AddCard({ onAdd, onDone }: { onAdd: (title: string) => void; onDone: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const save = () => {
    const title = field.current?.value.trim();
    if (title) onAdd(title);
    if (field.current) field.current.value = "";
    return Boolean(title);
  };
  return (
    <form className="add-card" onSubmit={(e) => { e.preventDefault(); if (!save()) onDone(); }}>
      <input ref={field} autoFocus aria-label="Card title" placeholder="What needs doing?" maxLength={80} enterKeyHint="done"
        onBlur={() => { save(); onDone(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.currentTarget.value = ""; onDone(); } }} />
    </form>
  );
}

function AddColumn({ boardId, columns }: { boardId: string; columns: Column[] }) {
  const [adding, setAdding] = useState(false);
  const add = (title: string) => send({ type: "column.create", id: newId(), boardId, title, pos: posAt(columns, columns.length) });
  if (!adding) return <button type="button" className="text-button add-column" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> Add a column</button>;
  return (
    <div className="column">
      <form className="add-card" onSubmit={(e) => e.preventDefault()}>
        <input autoFocus aria-label="Column title" placeholder="Column title" maxLength={80}
          onBlur={(e) => { if (e.target.value.trim()) void add(e.target.value.trim()); setAdding(false); }}
          onKeyDown={(e) => { if (e.key === "Escape") e.currentTarget.value = ""; if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }} />
      </form>
    </div>
  );
}
