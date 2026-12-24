import type { Command } from "../../shared/commands";
import type { Change, Entities, EntityName, Snapshot } from "../../shared/model";

export type Tables = { [K in EntityName]: Record<string, Entities[K]> };

export const emptyTables = (): Tables => ({
  page: {}, board: {}, column: {}, card: {}, comment: {}, notification: {}, member: {},
});

const index = <T extends { id: string }>(rows: T[]): Record<string, T> => Object.fromEntries(rows.map((r) => [r.id, r]));

export const tablesFrom = (s: Snapshot): Tables => ({
  page: index(s.pages), board: index(s.boards), column: index(s.columns), card: index(s.cards),
  comment: index(s.comments), notification: index(s.notifications), member: index(s.members),
});

export function applyChanges(tables: Tables, changes: Change[]): Tables {
  if (changes.length === 0) return tables;
  const next: Tables = { ...tables };
  const copied = new Set<EntityName>();
  for (const change of changes) {
    if (!copied.has(change.kind)) {
      (next as Record<string, unknown>)[change.kind] = { ...tables[change.kind] };
      copied.add(change.kind);
    }
    const table = next[change.kind] as Record<string, unknown>;
    if ("gone" in change) delete table[change.gone];
    else table[change.row.id] = change.row;
  }
  return next;
}

/**
 * What a command will most likely do, so the screen can react before the server answers.
 * The server stays in charge: its answer replaces this guess.
 */
export function predict(tables: Tables, command: Command, you: string): Change[] {
  const now = Date.now();
  switch (command.type) {
    case "page.create":
      return [{ kind: "page", row: { ...pick(command, "id", "parentId", "title", "pos"), text: "", createdBy: you, updatedBy: you, updatedAt: now, deletedAt: null } }];
    case "page.update": {
      const row = tables.page[command.id];
      return row ? [{ kind: "page", row: { ...row, ...command.patch } }] : [];
    }
    case "board.update": {
      const row = tables.board[command.id];
      return row ? [{ kind: "board", row: { ...row, ...command.patch } }] : [];
    }
    case "column.create":
      return [{ kind: "column", row: pick(command, "id", "boardId", "title", "pos") }];
    case "column.update": {
      const row = tables.column[command.id];
      return row ? [{ kind: "column", row: { ...row, ...command.patch } }] : [];
    }
    case "card.create":
      return [{ kind: "card", row: { ...pick(command, "id", "boardId", "columnId", "title", "pos"), description: "", assigneeId: null, dueOn: null, priority: "none", createdBy: you, updatedAt: now } }];
    case "card.update": {
      const row = tables.card[command.id];
      return row ? [{ kind: "card", row: { ...row, ...command.patch } }] : [];
    }
    case "card.delete":
      return [{ kind: "card", gone: command.id }];
    case "comment.create":
      return [{ kind: "comment", row: { ...pick(command, "id", "targetType", "targetId", "threadId", "body", "mentions", "anchor", "quote"), authorId: you, createdAt: now, editedAt: null, resolvedAt: null } }];
    case "comment.update": {
      const row = tables.comment[command.id];
      return row ? [{ kind: "comment", row: { ...row, body: command.body, editedAt: now } }] : [];
    }
    case "comment.resolve": {
      const row = tables.comment[command.id];
      return row ? [{ kind: "comment", row: { ...row, resolvedAt: command.resolved ? now : null } }] : [];
    }
    case "comment.delete":
      return [{ kind: "comment", gone: command.id }];
    case "notification.read":
      return Object.values(tables.notification)
        .filter((n) => !n.readAt && (command.id === null || n.id === command.id))
        .map((n) => ({ kind: "notification", row: { ...n, readAt: now } }));
    default:
      return [];
  }
}

function pick<T, K extends keyof T>(from: T, ...keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((k) => [k, from[k]])) as Pick<T, K>;
}
