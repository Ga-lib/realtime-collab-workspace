import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";
import { generateNKeysBetween } from "fractional-indexing";
import { actionFor, ClientMessage, type Command } from "../shared/commands";
import {
  CLOSE_DELETED,
  CLOSE_REMOVED,
  type Board,
  type Card,
  type Change,
  type Column,
  type Comment,
  type Notification,
  type Page,
  type Presence,
  type ServerMessage,
  type Snapshot,
} from "../shared/model";
import { PING, PONG } from "../shared/protocol";
import { can, type Role } from "../shared/roles";
import type { DemoContent } from "./demo";
import { randomId } from "./ids";
import { templateDocument } from "./templates";
import { readLiveUser, type LiveUser } from "./live-user";
import { findMember, listMembers } from "./members";

const LIMITS = { page: 300, board: 50, column: 400, card: 5000, comment: 10_000 } as const;
const NOTIFICATIONS_KEPT = 100;
const DEMO_LIFETIME_MS = 7 * 86_400_000;
const MESSAGE_BYTES = 64_000;
const CARD_FIELDS = "id, boardId, columnId, title, description, pos, assigneeId, dueOn, priority, createdBy, updatedAt";
const CARD_UNDO_MS = 7 * 86_400_000;
/** Far above what a person does by hand, low enough to stop a script from flooding everyone. */
const FLOOD = { messages: 150, perMs: 10_000 };
const CLOSE_FLOOD = 4429;

/** Raised when a command breaks a rule. The text is shown to the person who sent it. */
class Refused extends Error {}

interface Attachment extends LiveUser {
  connId: string;
  at: string;
}

type Table = "page" | "board" | "column_" | "card" | "comment" | "notification";
type Value = string | number | null;

/**
 * One object per workspace. Every change goes through it in order, so all members see the same
 * result, and it sends each change to everyone who is connected.
 */
export class WorkspaceRoom extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private recent = new WeakMap<WebSocket, { since: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.createTables();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  private createTables() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS page (
        id TEXT PRIMARY KEY, parentId TEXT, title TEXT NOT NULL, pos TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
        createdBy TEXT NOT NULL, updatedBy TEXT NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER);
      CREATE TABLE IF NOT EXISTS board (id TEXT PRIMARY KEY, title TEXT NOT NULL, pos TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS column_ (
        id TEXT PRIMARY KEY, boardId TEXT NOT NULL REFERENCES board(id) ON DELETE CASCADE,
        title TEXT NOT NULL, pos TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS card (
        id TEXT PRIMARY KEY, boardId TEXT NOT NULL REFERENCES board(id) ON DELETE CASCADE,
        columnId TEXT NOT NULL REFERENCES column_(id) ON DELETE CASCADE,
        title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', pos TEXT NOT NULL,
        assigneeId TEXT, dueOn TEXT, priority TEXT NOT NULL DEFAULT 'none',
        createdBy TEXT NOT NULL, updatedAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS card_board ON card(boardId);
      CREATE INDEX IF NOT EXISTS card_column ON card(columnId);
      CREATE TABLE IF NOT EXISTS comment (
        id TEXT PRIMARY KEY, targetType TEXT NOT NULL, targetId TEXT NOT NULL,
        threadId TEXT REFERENCES comment(id) ON DELETE CASCADE, body TEXT NOT NULL, mentions TEXT NOT NULL,
        anchor TEXT, quote TEXT, authorId TEXT NOT NULL, createdAt INTEGER NOT NULL, editedAt INTEGER, resolvedAt INTEGER);
      CREATE INDEX IF NOT EXISTS comment_target ON comment(targetId);
      CREATE INDEX IF NOT EXISTS comment_thread ON comment(threadId);
      CREATE TABLE IF NOT EXISTS notification (
        id TEXT PRIMARY KEY, userId TEXT NOT NULL, kind TEXT NOT NULL, actorId TEXT NOT NULL, targetType TEXT NOT NULL,
        targetId TEXT NOT NULL, preview TEXT NOT NULL, createdAt INTEGER NOT NULL, readAt INTEGER);
      CREATE INDEX IF NOT EXISTS notification_user ON notification(userId, createdAt);
    `);
    // Workspaces made before cards could be restored do not have this column yet.
    const columns = this.sql.exec<{ name: string }>("PRAGMA table_info(card)").toArray();
    if (!columns.some((c) => c.name === "deletedAt")) this.sql.exec("ALTER TABLE card ADD COLUMN deletedAt INTEGER");
  }

  // Sockets

  async fetch(request: Request): Promise<Response> {
    const user = readLiveUser(request);
    const [workspace, members] = await Promise.all([
      this.env.DB.prepare("SELECT id, name FROM workspaces WHERE id = ?").bind(user.workspaceId).first<{ id: string; name: string }>(),
      listMembers(this.env.DB, user.workspaceId),
    ]);
    const me = members.find((m) => m.id === user.userId);
    if (!workspace || !me) return new Response("Not a member", { status: 403 });

    const { 0: client, 1: server } = new WebSocketPair();
    const connId = randomId();
    this.ctx.acceptWebSocket(server, [user.userId]);
    server.serializeAttachment({ ...user, role: me.role, connId, at: "" } satisfies Attachment);
    const data: Snapshot = { workspace, you: user.userId, role: me.role, members, ...this.contents(user.userId), presence: this.presence() };
    this.send(server, { type: "snapshot", connId, data });
    this.announcePresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  private contents(userId: string) {
    return {
      pages: this.sql.exec("SELECT * FROM page").toArray() as unknown as Page[],
      boards: this.sql.exec("SELECT * FROM board").toArray() as unknown as Board[],
      columns: this.sql.exec("SELECT * FROM column_").toArray() as unknown as Column[],
      cards: this.sql.exec(`SELECT ${CARD_FIELDS} FROM card WHERE deletedAt IS NULL`).toArray() as unknown as Card[],
      comments: this.sql.exec("SELECT * FROM comment").toArray().map(toComment),
      notifications: this.sql
        .exec("SELECT * FROM notification WHERE userId = ? ORDER BY createdAt DESC LIMIT ?", userId, NOTIFICATIONS_KEPT)
        .toArray() as unknown as Notification[],
    };
  }

  async webSocketMessage(ws: WebSocket, raw: ArrayBuffer | string): Promise<void> {
    if (typeof raw !== "string" || raw.length > MESSAGE_BYTES) return ws.close(1009, "Message too large");
    if (this.isFlooding(ws)) return ws.close(CLOSE_FLOOD, "Too many changes at once");
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return ws.close(1003, "Malformed message");
    }
    const parsed = v.safeParse(ClientMessage, json);
    if (!parsed.success) {
      const cmdId = (json as { cmdId?: unknown } | null)?.cmdId;
      if (typeof cmdId === "string") this.send(ws, { type: "refused", cmdId, reason: "That change is not valid." });
      return;
    }

    const me = ws.deserializeAttachment() as Attachment;
    if (parsed.output.type === "at") {
      ws.serializeAttachment({ ...me, at: parsed.output.at });
      this.announcePresence();
      return;
    }

    const { cmdId, command } = parsed.output;
    try {
      if (!can(me.role, actionFor(command))) throw new Refused("Your role does not allow that.");
      const people = await this.checkPeople(me.workspaceId, command);
      const changes: Change[] = [];
      if (command.type === "page.create" && command.template && !this.find("page", command.id)) {
        await this.document(me.workspaceId, command.id).seed(templateDocument(command.template));
      }
      this.ctx.storage.transactionSync(() => this.apply(command, me, people, changes));
      this.publish(changes, cmdId);
      this.send(ws, { type: "ack", cmdId });
      if (command.type === "page.purge") await this.document(me.workspaceId, command.id).destroy();
    } catch (error) {
      if (!(error instanceof Refused)) console.error("Command failed", command.type, error);
      const reason = error instanceof Refused ? error.message : "Something went wrong. Try again.";
      this.send(ws, { type: "refused", cmdId, reason });
    }
  }

  private isFlooding(ws: WebSocket): boolean {
    const now = Date.now();
    const seen = this.recent.get(ws);
    if (!seen || now - seen.since > FLOOD.perMs) {
      this.recent.set(ws, { since: now, count: 1 });
      return false;
    }
    return ++seen.count > FLOOD.messages;
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.announcePresence(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.announcePresence(ws);
  }

  private send(ws: WebSocket, message: ServerMessage) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // The socket is closing. Its own close event cleans up.
    }
  }

  /** Sends changes to everyone. A notification only goes to the person it is for. */
  private publish(changes: Change[], cmdId?: string) {
    if (changes.length === 0) return;
    for (const ws of this.ctx.getWebSockets()) {
      const { userId } = ws.deserializeAttachment() as Attachment;
      const visible = changes.filter((c) => c.kind !== "notification" || !("row" in c) || c.row.userId === userId);
      if (visible.length > 0) this.send(ws, { type: "changes", cmdId, changes: visible });
    }
  }

  private presence(leaving?: WebSocket): Presence[] {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws !== leaving && ws.readyState === WebSocket.OPEN)
      .map((ws) => {
        const { connId, userId, at } = ws.deserializeAttachment() as Attachment;
        return { connId, userId, at };
      });
  }

  private announcePresence(leaving?: WebSocket) {
    const list = this.presence(leaving);
    for (const ws of this.ctx.getWebSockets()) if (ws !== leaving) this.send(ws, { type: "presence", list });
  }

  // Commands

  /** People named in a command must be members. Returns the ones who are. */
  private async checkPeople(workspaceId: string, command: Command): Promise<Set<string>> {
    const assignee = command.type === "card.update" ? command.patch.assigneeId : null;
    const named = command.type === "comment.create" ? command.mentions : assignee ? [assignee] : [];
    if (named.length === 0) return new Set();
    const members = new Set((await listMembers(this.env.DB, workspaceId)).map((m) => m.id));
    if (assignee && !members.has(assignee)) throw new Refused("That person is not in this workspace.");
    return new Set(named.filter((id) => members.has(id)));
  }

  private apply(command: Command, me: Attachment, people: Set<string>, out: Change[]) {
    const now = Date.now();
    switch (command.type) {
      case "page.create": {
        // A client that reconnects sends unconfirmed commands again, so creating twice is harmless.
        if (this.find("page", command.id)) return;
        this.checkLimit("page");
        if (command.parentId) this.need("page", command.parentId, "The parent page was deleted.");
        this.insert("page", {
          id: command.id, parentId: command.parentId, title: command.title, pos: command.pos, text: "",
          createdBy: me.userId, updatedBy: me.userId, updatedAt: now, deletedAt: null,
        });
        out.push(this.changed("page", command.id));
        return;
      }
      case "page.update": {
        this.need("page", command.id, "That page was deleted.");
        const { parentId } = command.patch;
        if (parentId) {
          this.need("page", parentId, "The parent page was deleted.");
          if (this.subtree(command.id).includes(parentId)) throw new Refused("A page cannot go inside itself.");
        }
        this.update("page", command.id, { ...command.patch, updatedBy: me.userId, updatedAt: now });
        out.push(this.changed("page", command.id));
        return;
      }
      case "page.delete":
        for (const id of this.subtree(command.id)) {
          this.sql.exec("UPDATE page SET deletedAt = ? WHERE id = ? AND deletedAt IS NULL", now, id);
          out.push(this.changed("page", id));
        }
        return;
      case "page.restore": {
        const page = this.need("page", command.id, "That page no longer exists.") as unknown as Page;
        const parent = page.parentId ? (this.find("page", page.parentId) as unknown as Page | undefined) : undefined;
        // Restore to the top level when the parent is still in the bin.
        if (!parent || parent.deletedAt) this.update("page", page.id, { parentId: null });
        for (const id of this.subtree(page.id)) {
          this.sql.exec("UPDATE page SET deletedAt = NULL WHERE id = ? AND deletedAt = ?", id, page.deletedAt);
          out.push(this.changed("page", id));
        }
        return;
      }
      case "page.purge": {
        const page = this.find("page", command.id) as unknown as Page | undefined;
        if (!page) return;
        if (!page.deletedAt) throw new Refused("Move the page to the bin first.");
        for (const child of this.sql.exec<{ id: string }>("SELECT id FROM page WHERE parentId = ?", page.id).toArray()) {
          this.update("page", child.id, { parentId: null });
          out.push(this.changed("page", child.id));
        }
        this.sql.exec("DELETE FROM page WHERE id = ?", page.id);
        this.dropDiscussion([page.id], out);
        out.push({ kind: "page", gone: page.id });
        return;
      }
      case "board.create": {
        if (this.find("board", command.id)) return;
        this.checkLimit("board");
        this.insert("board", { id: command.id, title: command.title, pos: command.pos });
        out.push(this.changed("board", command.id));
        const positions = generateNKeysBetween(null, null, 3);
        ["To do", "In progress", "Done"].forEach((title, i) => {
          const id = randomId();
          this.insert("column_", { id, boardId: command.id, title, pos: positions[i]! });
          out.push(this.changed("column_", id));
        });
        return;
      }
      case "board.update":
        this.need("board", command.id, "That board was deleted.");
        this.update("board", command.id, command.patch);
        out.push(this.changed("board", command.id));
        return;
      case "board.delete": {
        const cards = this.ids("SELECT id FROM card WHERE boardId = ?", command.id);
        const columns = this.ids("SELECT id FROM column_ WHERE boardId = ?", command.id);
        this.sql.exec("DELETE FROM card WHERE boardId = ?", command.id);
        this.sql.exec("DELETE FROM column_ WHERE boardId = ?", command.id);
        this.sql.exec("DELETE FROM board WHERE id = ?", command.id);
        this.dropDiscussion(cards, out);
        for (const gone of cards) out.push({ kind: "card", gone });
        for (const gone of columns) out.push({ kind: "column", gone });
        out.push({ kind: "board", gone: command.id });
        return;
      }
      case "column.create":
        if (this.find("column_", command.id)) return;
        this.checkLimit("column");
        this.need("board", command.boardId, "That board was deleted.");
        this.insert("column_", { id: command.id, boardId: command.boardId, title: command.title, pos: command.pos });
        out.push(this.changed("column_", command.id));
        return;
      case "column.update":
        this.need("column_", command.id, "That column was deleted.");
        this.update("column_", command.id, command.patch);
        out.push(this.changed("column_", command.id));
        return;
      case "column.delete": {
        const cards = this.ids("SELECT id FROM card WHERE columnId = ?", command.id);
        this.sql.exec("DELETE FROM card WHERE columnId = ?", command.id);
        this.sql.exec("DELETE FROM column_ WHERE id = ?", command.id);
        this.dropDiscussion(cards, out);
        for (const gone of cards) out.push({ kind: "card", gone });
        out.push({ kind: "column", gone: command.id });
        return;
      }
      case "card.create": {
        if (this.find("card", command.id)) return;
        this.checkLimit("card");
        this.needColumn(command.columnId, command.boardId);
        this.insert("card", {
          id: command.id, boardId: command.boardId, columnId: command.columnId, title: command.title, description: "",
          pos: command.pos, assigneeId: null, dueOn: null, priority: "none", createdBy: me.userId, updatedAt: now,
        });
        out.push(this.changed("card", command.id));
        return;
      }
      case "card.update": {
        const card = this.needCard(command.id) as unknown as Card;
        if (command.patch.columnId) this.needColumn(command.patch.columnId, card.boardId);
        if (command.patch.title?.trim() === "") throw new Refused("A card needs a title.");
        this.update("card", command.id, { ...command.patch, updatedAt: now });
        out.push(this.changed("card", command.id));
        const { assigneeId } = command.patch;
        if (assigneeId && assigneeId !== card.assigneeId) {
          this.notify(assigneeId, "assigned", me.userId, "card", card.id, card.title, out);
        }
        return;
      }
      case "card.delete":
        if (!this.find("card", command.id)) return;
        for (const old of this.ids("SELECT id FROM card WHERE deletedAt < ?", now - CARD_UNDO_MS)) {
          this.sql.exec("DELETE FROM card WHERE id = ?", old);
          this.dropDiscussion([old], out);
        }
        this.update("card", command.id, { deletedAt: now });
        out.push({ kind: "card", gone: command.id });
        return;
      case "card.restore": {
        const card = this.need("card", command.id, "That card can no longer be restored.");
        this.need("column_", card.columnId as string, "The column of that card was deleted.");
        this.update("card", command.id, { deletedAt: null });
        out.push(this.changed("card", command.id));
        return;
      }
      case "comment.create":
        this.addComment(command, me, people, out);
        return;
      case "comment.update": {
        this.ownComment(command.id, me);
        this.update("comment", command.id, { body: command.body, editedAt: now });
        out.push(this.changed("comment", command.id));
        return;
      }
      case "comment.resolve": {
        const comment = this.need("comment", command.id, "That comment was deleted.");
        if (comment.threadId) throw new Refused("Resolve the first comment of the thread.");
        this.update("comment", command.id, { resolvedAt: command.resolved ? now : null });
        out.push(this.changed("comment", command.id));
        return;
      }
      case "comment.delete": {
        if (!this.find("comment", command.id)) return;
        if (!can(me.role, "manage")) this.ownComment(command.id, me);
        const gone = [command.id, ...this.ids("SELECT id FROM comment WHERE threadId = ?", command.id)];
        this.sql.exec("DELETE FROM comment WHERE threadId = ?", command.id);
        this.sql.exec("DELETE FROM comment WHERE id = ?", command.id);
        for (const id of gone) out.push({ kind: "comment", gone: id });
        return;
      }
      case "notification.read": {
        const rows = this.ids(
          "SELECT id FROM notification WHERE userId = ?1 AND readAt IS NULL AND (?2 IS NULL OR id = ?2)",
          me.userId, command.id,
        );
        for (const id of rows) {
          this.update("notification", id, { readAt: now });
          out.push(this.changed("notification", id));
        }
        return;
      }
    }
  }

  private addComment(
    command: Extract<Command, { type: "comment.create" }>, me: Attachment, mentions: Set<string>, out: Change[],
  ) {
    if (this.find("comment", command.id)) return;
    this.checkLimit("comment");
    const { targetType, targetId, threadId } = command;
    const target = targetType === "card" ? this.needCard(targetId) : this.need("page", targetId, "That page was deleted.");
    if (threadId) {
      const first = this.need("comment", threadId, "That comment was deleted.");
      if (first.threadId || first.targetId !== targetId) throw new Refused("That thread does not exist here.");
    }
    this.insert("comment", {
      id: command.id, targetType, targetId, threadId, body: command.body, mentions: JSON.stringify([...mentions]),
      anchor: !threadId && command.anchor ? JSON.stringify(command.anchor) : null,
      quote: threadId ? null : command.quote,
      authorId: me.userId, createdAt: Date.now(), editedAt: null, resolvedAt: null,
    });
    out.push(this.changed("comment", command.id));

    const preview = command.body.slice(0, 140);
    for (const id of mentions) this.notify(id, "mention", me.userId, targetType, targetId, preview, out);
    if (threadId) {
      const others = new Set(this.ids("SELECT DISTINCT authorId AS id FROM comment WHERE threadId = ?1 OR id = ?1", threadId));
      for (const id of others) if (!mentions.has(id)) this.notify(id, "reply", me.userId, targetType, targetId, preview, out);
    } else if (target.assigneeId && !mentions.has(target.assigneeId as string)) {
      this.notify(target.assigneeId as string, "reply", me.userId, targetType, targetId, preview, out);
    }
  }

  private notify(
    userId: string, kind: Notification["kind"], actorId: string,
    targetType: "page" | "card", targetId: string, preview: string, out: Change[],
  ) {
    if (userId === actorId) return;
    const id = randomId();
    this.insert("notification", { id, userId, kind, actorId, targetType, targetId, preview, createdAt: Date.now(), readAt: null });
    this.sql.exec(
      `DELETE FROM notification WHERE userId = ?1 AND id NOT IN
        (SELECT id FROM notification WHERE userId = ?1 ORDER BY createdAt DESC, rowid DESC LIMIT ?2)`,
      userId, NOTIFICATIONS_KEPT,
    );
    out.push(this.changed("notification", id));
  }

  // Storage helpers. Table and column names always come from code, never from a message.

  private find(table: Table, id: string): Record<string, Value> | undefined {
    return this.sql.exec<Record<string, Value>>(`SELECT * FROM ${table} WHERE id = ?`, id).toArray()[0];
  }

  private need(table: Table, id: string, reason: string): Record<string, Value> {
    const row = this.find(table, id);
    if (!row) throw new Refused(reason);
    return row;
  }

  private needCard(id: string): Record<string, Value> {
    const card = this.need("card", id, "That card was deleted.");
    if (card.deletedAt) throw new Refused("That card was deleted.");
    return card;
  }

  private needColumn(columnId: string, boardId: string) {
    const column = this.need("column_", columnId, "That column was deleted.");
    if (column.boardId !== boardId) throw new Refused("That column is on another board.");
  }

  private ownComment(id: string, me: Attachment) {
    const comment = this.need("comment", id, "That comment was deleted.");
    if (comment.authorId !== me.userId) throw new Refused("Only the author can do that.");
  }

  private ids(query: string, ...values: Value[]): string[] {
    return this.sql.exec<{ id: string }>(query, ...values).toArray().map((r) => r.id);
  }

  private insert(table: Table, row: Record<string, Value>) {
    const keys = Object.keys(row);
    this.sql.exec(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`, ...Object.values(row));
  }

  private update(table: Table, id: string, patch: Record<string, Value | undefined>) {
    const entries = Object.entries(patch).filter((e): e is [string, Value] => e[1] !== undefined);
    if (entries.length === 0) return;
    this.sql.exec(`UPDATE ${table} SET ${entries.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`, ...entries.map((e) => e[1]), id);
  }

  private changed(table: Table, id: string): Change {
    const { deletedAt, ...row } = this.find(table, id)!;
    if (table === "page") row.deletedAt = deletedAt!;
    if (table === "comment") return { kind: "comment", row: toComment(row) };
    return { kind: table === "column_" ? "column" : table, row } as unknown as Change;
  }

  private checkLimit(kind: keyof typeof LIMITS) {
    const table = kind === "column" ? "column_" : kind;
    const { n } = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one();
    if (n >= LIMITS[kind]) throw new Refused(`This workspace has reached its limit of ${LIMITS[kind]} ${kind}s.`);
  }

  private subtree(id: string): string[] {
    return this.ids(
      `WITH RECURSIVE tree(id) AS (SELECT id FROM page WHERE id = ? UNION SELECT p.id FROM page p JOIN tree t ON p.parentId = t.id)
       SELECT id FROM tree`,
      id,
    );
  }

  private dropDiscussion(targetIds: string[], out: Change[]) {
    for (const target of targetIds) {
      for (const gone of this.ids("SELECT id FROM comment WHERE targetId = ?", target)) out.push({ kind: "comment", gone });
      for (const gone of this.ids("SELECT id FROM notification WHERE targetId = ?", target)) out.push({ kind: "notification", gone });
      this.sql.exec("DELETE FROM comment WHERE targetId = ?", target);
      this.sql.exec("DELETE FROM notification WHERE targetId = ?", target);
    }
  }

  private document(workspaceId: string, pageId: string) {
    return this.env.DOCUMENTS.getByName(`${workspaceId}/${pageId}`);
  }

  // Called by the Worker and by documents.

  async seed(workspaceId: string, userId: string, demo: DemoContent): Promise<void> {
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      for (const page of demo.pages) {
        this.insert("page", { ...page, text: "", createdBy: userId, updatedBy: userId, updatedAt: now, deletedAt: null });
      }
      this.insert("board", demo.board);
      for (const column of demo.columns) this.insert("column_", column);
      for (const card of demo.cards) this.insert("card", { ...card, createdBy: userId, updatedAt: now });
      this.sql.exec("INSERT INTO meta (id, value) VALUES ('workspaceId', ?)", workspaceId);
    });
    await Promise.all(Object.entries(demo.documents).map(([id, update]) => this.document(workspaceId, id).seed(update)));
    await this.ctx.storage.setAlarm(now + DEMO_LIFETIME_MS);
  }

  /** Demo workspaces are removed after a week, unless an owner has turned the guest into an account. */
  async alarm(): Promise<void> {
    const id = this.sql.exec<{ value: string }>("SELECT value FROM meta WHERE id = 'workspaceId'").toArray()[0]?.value;
    if (!id) return;
    const kept = (await listMembers(this.env.DB, id)).some((m) => m.role === "owner" && !m.isGuest);
    if (kept) return;
    await this.destroy(id);
    await this.env.DB.batch([
      this.env.DB.prepare("DELETE FROM workspaces WHERE id = ?").bind(id),
      this.env.DB
        .prepare("DELETE FROM users WHERE isGuest = 1 AND createdAt < ? AND id NOT IN (SELECT userId FROM members)")
        .bind(Date.now() - 86_400_000),
    ]);
  }

  async hasPage(id: string): Promise<boolean> {
    return this.find("page", id) !== undefined;
  }

  async pageText(id: string, text: string): Promise<void> {
    if (!this.find("page", id)) return;
    this.update("page", id, { text, updatedAt: Date.now() });
    this.publish([this.changed("page", id)]);
  }

  async renamed(name: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) this.send(ws, { type: "workspace", name });
  }

  /** Reads the member again and applies the result to every open socket, documents included. */
  async memberChanged(workspaceId: string, userId: string): Promise<void> {
    const member = await findMember(this.env.DB, workspaceId, userId);
    const role: Role | null = member?.role ?? null;
    for (const ws of this.ctx.getWebSockets(userId)) {
      if (!role) {
        ws.close(CLOSE_REMOVED, "Removed from the workspace");
        continue;
      }
      const before = ws.deserializeAttachment() as Attachment;
      ws.serializeAttachment({ ...before, role });
      if (before.role !== role) this.send(ws, { type: "role", role });
    }
    this.publish([member ? { kind: "member", row: member } : { kind: "member", gone: userId }]);
    await Promise.all(this.ids("SELECT id FROM page").map((id) => this.document(workspaceId, id).setRole(userId, role)));
  }

  async destroy(workspaceId: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(CLOSE_DELETED, "This workspace was deleted");
    await Promise.all(this.ids("SELECT id FROM page").map((id) => this.document(workspaceId, id).destroy()));
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.createTables();
  }
}

function toComment(row: Record<string, unknown>): Comment {
  return {
    ...row,
    mentions: JSON.parse(row.mentions as string),
    anchor: row.anchor ? JSON.parse(row.anchor as string) : null,
  } as unknown as Comment;
}
