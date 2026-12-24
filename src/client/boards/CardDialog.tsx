import { Trash2, X } from "lucide-react";
import { useEffect } from "react";
import { LABELS, type Card, type Column, type Priority } from "../../shared/model";
import { byPos, posAt } from "../../shared/order";
import { Discussion } from "../app/Discussion";
import { goTo, send, useCan, useWorkspace } from "../app/store";
import { Here } from "../docs/PageView";
import { Dialog, DraftField } from "../ui/controls";
import { toast } from "../ui/toast";
import { PRIORITY_NAMES } from "./details";

export function CardDialog({ card, columns, onClose }: { card: Card; columns: Column[]; onClose: () => void }) {
  const canEdit = useCan("edit");
  const members = useWorkspace((s) => s.tables.member);
  const update = (patch: Partial<Pick<Card, "title" | "description" | "columnId" | "pos" | "assigneeId" | "dueOn" | "priority">>) =>
    send({ type: "card.update", id: card.id, patch });

  useEffect(() => {
    goTo(`c/${card.id}`);
    return () => goTo(`b/${card.boardId}`);
  }, [card.id, card.boardId]);

  const moveTo = (columnId: string) => {
    const there = Object.values(useWorkspace.getState().tables.card).filter((c) => c.columnId === columnId).sort(byPos);
    void update({ columnId, pos: posAt(there, there.length) });
  };

  return (
    <Dialog label={card.title} className="card-dialog" onClose={onClose}>
      <header>
        <DraftField className="card-title" label="Card title" maxLength={200} required value={card.title} disabled={!canEdit} onSave={(title) => update({ title: title.trim() })} />
        <Here at={`c/${card.id}`} />
        <button type="button" className="icon-button" aria-label="Close card" onClick={onClose}><X size={18} /></button>
      </header>
      <fieldset className="fields" disabled={!canEdit}>
        <label>Column
          <select value={card.columnId} onChange={(e) => moveTo(e.target.value)}>
            {columns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </label>
        <label>Assigned to
          <select value={card.assigneeId ?? ""} onChange={(e) => update({ assigneeId: e.target.value || null })}>
            <option value="">Nobody</option>
            {card.assigneeId && !members[card.assigneeId] && <option value={card.assigneeId}>Former member</option>}
            {Object.values(members).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label>Due
          <input type="date" value={card.dueOn ?? ""} onChange={(e) => update({ dueOn: e.target.value || null })} />
        </label>
        <label>Priority
          <select value={card.priority} onChange={(e) => update({ priority: e.target.value as Priority })}>
            {LABELS.map((p) => <option key={p} value={p}>{PRIORITY_NAMES[p]}</option>)}
          </select>
        </label>
      </fieldset>
      <DraftField multiline className="card-description" label="Description" placeholder={canEdit ? "Add a description" : "No description"} maxLength={10000}
        value={card.description} disabled={!canEdit} onSave={(description) => update({ description })} />
      <h2>Comments</h2>
      <Discussion targetType="card" targetId={card.id} />
      {canEdit && (
        <button type="button" className="text-button danger" onClick={() => {
          onClose();
          void send({ type: "card.delete", id: card.id }).then((ok) => {
            if (ok) toast(`Deleted "${card.title}".`, { label: "Undo", run: () => void send({ type: "card.restore", id: card.id }) });
          });
        }}>
          <Trash2 size={16} aria-hidden /> Delete card
        </button>
      )}
    </Dialog>
  );
}
