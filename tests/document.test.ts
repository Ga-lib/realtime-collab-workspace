import { evictDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as encoding from "lib0/encoding";
import { describe, expect, it } from "vitest";
import { DOC_AWARENESS } from "../src/shared/protocol";
import { Client, join, pause, signUp } from "./helpers";

async function pageFor(client: Client, workspaceId: string) {
  const live = await client.live(workspaceId);
  await live.run({ type: "page.create", id: "page01", parentId: null, title: "Notes", pos: "a0" });
  return live;
}

describe("live documents", () => {
  it("merges edits made at the same time", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    await pageFor(owner, workspaceId);
    const { client: other } = await join(owner, workspaceId, "Other", "editor");
    const [a, b] = [await owner.document(workspaceId, "page01"), await other.document(workspaceId, "page01")];
    a.type("from the owner");
    b.type("from the other");
    const both = (t: string) => t.includes("from the owner") && t.includes("from the other");
    await Promise.all([a.until(both), b.until(both)]);
    expect(a.text).toBe(b.text);
  });

  it("keeps the text after the object is evicted, and makes it searchable", async () => {
    const { client, workspaceId } = await signUp("Owner");
    await pageFor(client, workspaceId);
    const first = await client.document(workspaceId, "page01");
    first.type("remember this line");
    await pause(1600);
    await evictDurableObject(env.DOCUMENTS.getByName(`${workspaceId}/page01`));
    const second = await client.document(workspaceId, "page01");
    await second.until((t) => t.includes("remember this line"));
    expect((await client.live(workspaceId)).snapshot.pages[0]!.text).toBe("remember this line");
  });

  it("ignores edits from people who may only read or comment", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    await pageFor(owner, workspaceId);
    const viewer = await join(owner, workspaceId, "Viewer", "viewer");
    const [a, b] = [await owner.document(workspaceId, "page01"), await viewer.client.document(workspaceId, "page01")];
    b.type("not allowed");
    a.type("allowed");
    await b.until((t) => t.includes(">allowed<"));
    await pause(200);
    expect(a.text).not.toContain("not allowed");

    // The new role reaches the connection that is already open.
    await owner.call("PATCH", `/api/workspaces/${workspaceId}/members/${viewer.id}`, { role: "editor" });
    b.type("now allowed");
    await pause(200);
    const c = await viewer.client.document(workspaceId, "page01");
    c.type("third line");
    await a.until((t) => t.includes("third line"));
  });

  it("does not relay a cursor that claims to be someone else", async () => {
    const { client: owner, workspaceId, id } = await signUp("Owner");
    await pageFor(owner, workspaceId);
    const other = await join(owner, workspaceId, "Other", "editor");
    const [a, b] = [await owner.document(workspaceId, "page01"), await other.client.document(workspaceId, "page01")];
    const seen: number[] = [];
    a.ws.addEventListener("message", (e) => seen.push(new Uint8Array(e.data as ArrayBuffer)[0]!));
    const cursor = (userId: string) => {
      const inner = encoding.createEncoder();
      encoding.writeVarUint(inner, 1);
      encoding.writeVarUint(inner, b.doc.clientID);
      encoding.writeVarUint(inner, 1);
      encoding.writeVarString(inner, JSON.stringify({ user: { id: userId } }));
      const out = encoding.createEncoder();
      encoding.writeVarUint(out, DOC_AWARENESS);
      encoding.writeVarUint8Array(out, encoding.toUint8Array(inner));
      return encoding.toUint8Array(out);
    };
    b.ws.send(cursor(id));
    await pause(200);
    expect(seen).not.toContain(DOC_AWARENESS);
    b.ws.send(cursor(other.id));
    await pause(200);
    expect(seen).toContain(DOC_AWARENESS);
  });

  it("does not open a page from another workspace", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    await pageFor(owner, workspaceId);
    const stranger = await signUp("Stranger");
    expect((await stranger.client.socket(`/api/workspaces/${workspaceId}/pages/page01/live`)).status).toBe(404);
    expect((await stranger.client.socket(`/api/workspaces/${stranger.workspaceId}/pages/page01/live`)).status).toBe(404);
  });
});
