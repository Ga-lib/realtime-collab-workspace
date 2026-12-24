import { SELF } from "cloudflare:test";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as sync from "y-protocols/sync";
import * as Y from "yjs";
import type { Command } from "../src/shared/commands";
import type { ServerMessage, Snapshot } from "../src/shared/model";
import { DOC_FIELD, DOC_SYNC } from "../src/shared/protocol";
import { randomId } from "../src/worker/ids";

const ORIGIN = "https://boithok.test";

export class Client {
  cookie = "";

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await SELF.fetch(ORIGIN + path, {
      method,
      headers: { origin: ORIGIN, cookie: this.cookie, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = response.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, data: (await response.json()) as any };
  }

  async socket(path: string, origin = ORIGIN): Promise<{ status: number; ws: WebSocket | null }> {
    const response = await SELF.fetch(ORIGIN + path, { headers: { upgrade: "websocket", origin, cookie: this.cookie } });
    response.webSocket?.accept();
    return { status: response.status, ws: response.webSocket };
  }

  async live(workspaceId: string): Promise<Live> {
    const { ws } = await this.socket(`/api/workspaces/${workspaceId}/live`);
    const live = new Live(ws!);
    await live.until((m) => m.type === "snapshot");
    return live;
  }

  async document(workspaceId: string, pageId: string): Promise<LiveDocument> {
    const { ws } = await this.socket(`/api/workspaces/${workspaceId}/pages/${pageId}/live`);
    return new LiveDocument(ws!);
  }
}

export async function signUp(name: string): Promise<{ client: Client; workspaceId: string; id: string }> {
  const client = new Client();
  const { data } = await client.call("POST", "/api/auth/signup", {
    name, email: `${name.toLowerCase()}-${randomId(6)}@example.com`, password: "long enough password",
  });
  const me = await client.call("GET", "/api/me");
  return { client, workspaceId: data.workspaceId, id: me.data.me.id };
}

/** Invites a new person into a workspace with the given role. */
export async function join(owner: Client, workspaceId: string, name: string, role: string) {
  const { data } = await owner.call("POST", `/api/workspaces/${workspaceId}/invites`, { role });
  const client = new Client();
  await client.call("POST", `/api/invites/${data.invite.token}/accept`, { name });
  const me = await client.call("GET", "/api/me");
  return { client, id: me.data.me.id as string };
}

export class Live {
  messages: ServerMessage[] = [];
  closed: number | null = null;
  private wake = () => {};

  constructor(readonly ws: WebSocket) {
    ws.addEventListener("message", (e) => {
      this.messages.push(JSON.parse(e.data as string));
      this.wake();
    });
    ws.addEventListener("close", (e) => {
      this.closed = e.code;
      this.wake();
    });
  }

  get snapshot(): Snapshot {
    const first = this.messages.find((m) => m.type === "snapshot");
    return (first as Extract<ServerMessage, { type: "snapshot" }>).data;
  }

  async wait(done: () => boolean): Promise<void> {
    const end = Date.now() + 5000;
    while (!done()) {
      if (Date.now() > end) throw new Error(`Timed out. Got: ${JSON.stringify(this.messages).slice(-600)}`);
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        setTimeout(resolve, 100);
      });
    }
  }

  async until(match: (m: ServerMessage) => boolean): Promise<ServerMessage> {
    await this.wait(() => this.messages.some(match));
    return this.messages.find(match)!;
  }

  async run(command: Command): Promise<ServerMessage> {
    const cmdId = randomId();
    this.ws.send(JSON.stringify({ type: "cmd", cmdId, command }));
    return this.until((m) => (m.type === "ack" || m.type === "refused") && m.cmdId === cmdId);
  }
}

export class LiveDocument {
  doc = new Y.Doc();
  closed: number | null = null;

  constructor(readonly ws: WebSocket) {
    ws.binaryType = "arraybuffer";
    ws.addEventListener("message", (e) => {
      const decoder = decoding.createDecoder(new Uint8Array(e.data as ArrayBuffer));
      if (decoding.readVarUint(decoder) !== DOC_SYNC) return;
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, DOC_SYNC);
      sync.readSyncMessage(decoder, reply, this.doc, this);
      if (encoding.length(reply) > 1) ws.send(encoding.toUint8Array(reply));
    });
    ws.addEventListener("close", (e) => (this.closed = e.code));
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      const out = encoding.createEncoder();
      encoding.writeVarUint(out, DOC_SYNC);
      sync.writeUpdate(out, update);
      ws.send(encoding.toUint8Array(out));
    });
    const hello = encoding.createEncoder();
    encoding.writeVarUint(hello, DOC_SYNC);
    sync.writeSyncStep1(hello, this.doc);
    ws.send(encoding.toUint8Array(hello));
  }

  type(text: string) {
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(text)]);
    this.doc.getXmlFragment(DOC_FIELD).push([paragraph]);
  }

  get text(): string {
    return this.doc.getXmlFragment(DOC_FIELD).toString();
  }

  async until(done: (text: string) => boolean): Promise<void> {
    const end = Date.now() + 5000;
    while (!done(this.text)) {
      if (Date.now() > end) throw new Error(`Timed out. The document is: ${this.text}`);
      await pause(25);
    }
  }
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
