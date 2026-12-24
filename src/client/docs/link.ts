import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awareness from "y-protocols/awareness";
import * as sync from "y-protocols/sync";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { DOC_AWARENESS, DOC_GONE, DOC_SYNC, DOC_WHO } from "../../shared/protocol";
import { documentStore } from "../offline";
import { Socket, type LinkStatus } from "../socket";

const EDIT_BATCH_MS = 60;
const CURSOR_BATCH_MS = 100;

const envelope = (kind: number, write: (e: encoding.Encoder) => void) => {
  const out = encoding.createEncoder();
  encoding.writeVarUint(out, kind);
  write(out);
  return encoding.toUint8Array(out);
};

/** Keeps one Yjs document in step with its room on the server. */
export class DocumentLink {
  readonly doc = new Y.Doc();
  readonly awareness = new awareness.Awareness(this.doc);
  private readonly socket: Socket;
  /** The copy on this device. It opens the page offline and holds edits until they are sent. */
  private readonly local: IndexeddbPersistence;
  private edits: Uint8Array[] = [];
  private editTimer: ReturnType<typeof setTimeout> | undefined;
  private cursorTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    workspaceId: string,
    pageId: string,
    private readonly on: { synced: () => void; status: (status: LinkStatus) => void },
  ) {
    this.local = new IndexeddbPersistence(documentStore(workspaceId, pageId), this.doc);
    this.local.on("synced", () => this.doc.store.clients.size > 0 && on.synced());
    this.doc.on("update", this.edited);
    this.awareness.on("update", this.moved);
    this.socket = new Socket(`/workspaces/${workspaceId}/pages/${pageId}/live`, {
      open: () => {
        // The full exchange below covers everything typed while offline.
        this.edits = [];
        this.socket.send(envelope(DOC_SYNC, (e) => sync.writeSyncStep1(e, this.doc)));
        this.sendCursor();
      },
      message: (data) => this.receive(new Uint8Array(data as ArrayBuffer)),
      status: (status) => {
        const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
        awareness.removeAwarenessStates(this.awareness, others, this);
        // Without this a page that was deleted or grew too large would come back from this device.
        if (status === "deleted" || status === "removed" || status === "too-large") void this.local.clearData();
        on.status(status);
      },
    });
  }

  private receive(data: Uint8Array) {
    const decoder = decoding.createDecoder(data);
    switch (decoding.readVarUint(decoder)) {
      case DOC_SYNC: {
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, DOC_SYNC);
        const step = sync.readSyncMessage(decoder, reply, this.doc, this);
        if (encoding.length(reply) > 1) this.socket.send(encoding.toUint8Array(reply));
        if (step === sync.messageYjsSyncStep2) {
          this.on.synced();
          this.on.status("live");
        }
        return;
      }
      case DOC_AWARENESS:
        awareness.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
        return;
      case DOC_GONE:
        awareness.removeAwarenessStates(this.awareness, [decoding.readVarUint(decoder)], this);
        return;
      case DOC_WHO:
        this.sendCursor();
    }
  }

  private edited = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return;
    this.edits.push(update);
    this.editTimer ??= setTimeout(this.sendEdits, EDIT_BATCH_MS);
  };

  private sendEdits = () => {
    clearTimeout(this.editTimer);
    this.editTimer = undefined;
    if (this.edits.length === 0 || !this.socket.isOpen) return;
    const update = Y.mergeUpdates(this.edits);
    this.edits = [];
    this.socket.send(envelope(DOC_SYNC, (e) => sync.writeUpdate(e, update)));
  };

  private moved = (_: unknown, origin: unknown) => {
    if (origin === "local") this.cursorTimer ??= setTimeout(this.sendCursor, CURSOR_BATCH_MS);
  };

  private sendCursor = () => {
    clearTimeout(this.cursorTimer);
    this.cursorTimer = undefined;
    if (!(this.awareness.getLocalState() as { user?: unknown } | null)?.user) return;
    const update = awareness.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]);
    this.socket.send(envelope(DOC_AWARENESS, (e) => encoding.writeVarUint8Array(e, update)));
  };

  close() {
    this.sendEdits();
    clearTimeout(this.cursorTimer);
    this.socket.close();
    void this.local.destroy();
    this.awareness.destroy();
    this.doc.destroy();
  }
}
