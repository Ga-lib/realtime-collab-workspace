import { DurableObject } from "cloudflare:workers";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as sync from "y-protocols/sync";
import * as Y from "yjs";
import { CLOSE_DELETED, CLOSE_REMOVED, CLOSE_TOO_LARGE, type PageVersion } from "../shared/model";
import { DOC_AWARENESS, DOC_FIELD, DOC_GONE, DOC_SYNC, DOC_WHO, PING, PONG } from "../shared/protocol";
import { can, type Role } from "../shared/roles";
import { plainText } from "./doc-content";
import { readLiveUser, type LiveUser } from "./live-user";

const FLUSH_MS = 1000;
const TEXT_EVERY_MS = 10_000;
const COMPACT_AFTER = 100;
const CHUNK = 1_500_000;
const MAX_DOCUMENT = 8_000_000;
const VERSION_EVERY_MS = 10 * 60_000;
const VERSIONS_KEPT = 50;
/** An empty Yjs document still takes two bytes. */
const EMPTY_DOCUMENT = 2;
const TOO_LARGE = "This page is too large";

interface Attachment extends LiveUser {
  clientId: number | null;
}

/**
 * One object per document. It keeps the Yjs document, relays edits and cursors, and stores
 * edits in its own SQLite database. Sockets hibernate, so an idle document costs nothing.
 */
export class DocumentRoom extends DurableObject<Env> {
  private doc: Y.Doc | null = null;
  private size = 0;
  private pending: Uint8Array[] = [];
  private editors = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastText = 0;
  private nextVersionAt: number | null = null;
  private place: { workspaceId: string; pageId: string } | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.createTables();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  private createTables() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS updates (n INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshot (part INTEGER PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, createdAt INTEGER NOT NULL, authors TEXT NOT NULL, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS authors (userId TEXT PRIMARY KEY);
    `);
  }

  private load(): Y.Doc {
    if (this.doc) return this.doc;
    const doc = new Y.Doc();
    const parts = this.ctx.storage.sql
      .exec<{ data: ArrayBuffer }>("SELECT data FROM snapshot ORDER BY part")
      .toArray()
      .map((r) => new Uint8Array(r.data));
    if (parts.length > 0) Y.applyUpdate(doc, concat(parts));
    this.size = parts.reduce((sum, p) => sum + p.length, 0);
    for (const row of this.ctx.storage.sql.exec<{ data: ArrayBuffer }>("SELECT data FROM updates ORDER BY n")) {
      Y.applyUpdate(doc, new Uint8Array(row.data));
      this.size += row.data.byteLength;
    }
    this.doc = doc;
    return doc;
  }

  async fetch(request: Request): Promise<Response> {
    const user = readLiveUser(request);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [user.userId]);
    server.serializeAttachment({ ...user, clientId: null } satisfies Attachment);

    const hello = encoding.createEncoder();
    encoding.writeVarUint(hello, DOC_SYNC);
    sync.writeSyncStep1(hello, this.load());
    server.send(encoding.toUint8Array(hello));
    this.broadcast(new Uint8Array([DOC_WHO]), server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    if (typeof message === "string") return;
    if (message.byteLength > MAX_DOCUMENT) return ws.close(CLOSE_TOO_LARGE, TOO_LARGE);
    const bytes = new Uint8Array(message);
    try {
      const decoder = decoding.createDecoder(bytes);
      const kind = decoding.readVarUint(decoder);
      if (kind === DOC_SYNC) this.onSync(ws, decoder);
      else if (kind === DOC_AWARENESS) this.onAwareness(ws, decoder, bytes);
    } catch (error) {
      console.warn("Dropped a malformed document message", error);
      ws.close(1003, "Malformed message");
    }
  }

  private onSync(ws: WebSocket, decoder: decoding.Decoder) {
    const step = decoding.readVarUint(decoder);
    const payload = decoding.readVarUint8Array(decoder);
    const doc = this.load();

    if (step === sync.messageYjsSyncStep1) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, DOC_SYNC);
      sync.writeSyncStep2(reply, doc, payload);
      ws.send(encoding.toUint8Array(reply));
      return;
    }

    const { role, userId, workspaceId, pageId } = ws.deserializeAttachment() as Attachment;
    if (!can(role, "edit")) return;
    if (this.size + payload.length > MAX_DOCUMENT) return ws.close(CLOSE_TOO_LARGE, TOO_LARGE);

    this.keepVersionIfDue();

    // Yjs reports only what was new, so a repeated update is neither stored nor sent again.
    let fresh: Uint8Array | null = null;
    const capture = (update: Uint8Array) => (fresh = update);
    doc.on("update", capture);
    try {
      Y.applyUpdate(doc, payload);
    } finally {
      doc.off("update", capture);
    }
    if (!fresh) return;
    this.place = { workspaceId, pageId: pageId! };
    this.queue(fresh, userId);

    const out = encoding.createEncoder();
    encoding.writeVarUint(out, DOC_SYNC);
    sync.writeUpdate(out, fresh);
    this.broadcast(encoding.toUint8Array(out), ws);
  }

  private onAwareness(ws: WebSocket, decoder: decoding.Decoder, bytes: Uint8Array) {
    const info = ws.deserializeAttachment() as Attachment;
    const update = decoding.createDecoder(decoding.readVarUint8Array(decoder));
    // A socket may speak for exactly one client, and only under its own user ID.
    if (decoding.readVarUint(update) !== 1) return;
    const clientId = decoding.readVarUint(update);
    decoding.readVarUint(update);
    const state = JSON.parse(decoding.readVarString(update)) as { user?: { id?: string } } | null;
    if (state && state.user?.id !== info.userId) return;
    if (info.clientId === null) ws.serializeAttachment({ ...info, clientId });
    else if (info.clientId !== clientId) return;
    this.broadcast(bytes, ws);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.leave(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.leave(ws);
  }

  private leave(ws: WebSocket) {
    const { clientId } = ws.deserializeAttachment() as Attachment;
    if (clientId !== null) {
      const out = encoding.createEncoder();
      encoding.writeVarUint(out, DOC_GONE);
      encoding.writeVarUint(out, clientId);
      this.broadcast(encoding.toUint8Array(out), ws);
    }
    this.flush();
  }

  private broadcast(data: Uint8Array, except: WebSocket) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ws.send(data);
      } catch {
        // The socket is closing. Its own close event cleans up.
      }
    }
  }

  /**
   * Edits are grouped for one second before they are written. If the object stops inside that
   * second nothing is lost: every client still holds the edit and sends it again on reconnect.
   */
  private queue(update: Uint8Array, userId: string) {
    this.pending.push(update);
    this.editors.add(userId);
    this.size += update.length;
    this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  private flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending.length === 0) return;
    const merged = Y.mergeUpdates(this.pending);
    this.pending = [];
    const sql = this.ctx.storage.sql;
    if (merged.length < CHUNK) sql.exec("INSERT INTO updates (data) VALUES (?)", merged);
    const { n } = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM updates").one();
    if (merged.length >= CHUNK || n > COMPACT_AFTER) this.compact();
    for (const id of this.editors) sql.exec("INSERT OR IGNORE INTO authors (userId) VALUES (?)", id);
    this.editors.clear();
    if (Date.now() - this.lastText > TEXT_EVERY_MS || this.ctx.getWebSockets().length <= 1) {
      this.lastText = Date.now();
      this.ctx.waitUntil(this.reportText());
    }
  }

  private compact() {
    const full = Y.encodeStateAsUpdate(this.load());
    this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      sql.exec("DELETE FROM snapshot");
      sql.exec("DELETE FROM updates");
      for (let i = 0; i * CHUNK < full.length; i++) {
        sql.exec("INSERT INTO snapshot (part, data) VALUES (?, ?)", i, full.slice(i * CHUNK, (i + 1) * CHUNK));
      }
    });
    this.size = full.length;
  }

  /**
   * Called right before an edit. When the last version is older than ten minutes it keeps the text
   * as it is now, so there is always a copy from before someone cleared or rewrote the page.
   */
  private keepVersionIfDue() {
    const now = Date.now();
    if (this.nextVersionAt === null) {
      const { last } = this.ctx.storage.sql.exec<{ last: number | null }>("SELECT MAX(createdAt) AS last FROM versions").one();
      const isNew = last === null && this.size <= EMPTY_DOCUMENT;
      this.nextVersionAt = isNew ? now + VERSION_EVERY_MS : (last ?? 0) + VERSION_EVERY_MS;
    }
    if (now >= this.nextVersionAt) this.keepVersion();
  }

  private keepVersion() {
    this.flush();
    this.nextVersionAt = Date.now() + VERSION_EVERY_MS;
    const sql = this.ctx.storage.sql;
    const state = Y.encodeStateAsUpdate(this.load());
    if (state.length > CHUNK) return;
    const authors = sql.exec<{ userId: string }>("SELECT userId FROM authors").toArray().map((r) => r.userId);
    const { n } = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM versions").one();
    if (n > 0 && authors.length === 0) return; // Nothing changed since the last version.
    sql.exec("INSERT INTO versions (createdAt, authors, data) VALUES (?, ?, ?)", Date.now(), JSON.stringify(authors), state);
    sql.exec("DELETE FROM authors");
    sql.exec("DELETE FROM versions WHERE id NOT IN (SELECT id FROM versions ORDER BY id DESC LIMIT ?)", VERSIONS_KEPT);
  }

  /** Gives the workspace the current text, so search covers document contents. */
  private async reportText() {
    if (!this.place) return;
    const text = plainText(this.load().getXmlFragment(DOC_FIELD));
    await this.env.WORKSPACES.getByName(this.place.workspaceId).pageText(this.place.pageId, text);
  }

  // Called by the Worker and by the workspace.

  async seed(update: Uint8Array): Promise<void> {
    if (this.load().store.clients.size > 0) return;
    Y.applyUpdate(this.load(), update);
    this.compact();
  }

  async versions(): Promise<PageVersion[]> {
    return this.ctx.storage.sql
      .exec<{ id: number; createdAt: number; authors: string }>("SELECT id, createdAt, authors FROM versions ORDER BY id DESC")
      .toArray()
      .map((r) => ({ ...r, authors: JSON.parse(r.authors) as string[] }));
  }

  /** Keeps the current text right away. Used before an older version is restored. */
  async saveVersion(): Promise<void> {
    this.keepVersion();
  }

  async version(id: number): Promise<ArrayBuffer | null> {
    return this.ctx.storage.sql.exec<{ data: ArrayBuffer }>("SELECT data FROM versions WHERE id = ?", id).toArray()[0]?.data ?? null;
  }

  async setRole(userId: string, role: Role | null): Promise<void> {
    for (const ws of this.ctx.getWebSockets(userId)) {
      if (role === null) ws.close(CLOSE_REMOVED, "Removed from the workspace");
      else ws.serializeAttachment({ ...(ws.deserializeAttachment() as Attachment), role });
    }
  }

  async destroy(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(CLOSE_DELETED, "This page was deleted");
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = [];
    this.doc = null;
    this.size = 0;
    this.nextVersionAt = null;
    this.editors.clear();
    await this.ctx.storage.deleteAll();
    this.createTables();
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
