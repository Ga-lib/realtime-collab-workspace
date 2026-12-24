import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { Client, join, pause, signUp } from "./helpers";

const PASSWORD = "long enough password";

async function boardWithCard(client: Client, workspaceId: string) {
  const live = await client.live(workspaceId);
  await live.run({ type: "board.create", id: "board1", title: "Launch", pos: "a0" });
  const { columns } = (await client.live(workspaceId)).snapshot;
  await live.run({ type: "card.create", id: "card01", boardId: "board1", columnId: columns[0]!.id, title: "Write copy", pos: "a0" });
  return { live, columns };
}

describe("recovery", () => {
  it("restores a deleted card with its comments", async () => {
    const { client, workspaceId } = await signUp("Owner");
    const { live } = await boardWithCard(client, workspaceId);
    await live.run({ type: "comment.create", id: "note01", targetType: "card", targetId: "card01", threadId: null, body: "Keep me", mentions: [], anchor: null, quote: null });
    await live.run({ type: "card.delete", id: "card01" });
    expect((await client.live(workspaceId)).snapshot.cards).toEqual([]);
    expect((await live.run({ type: "card.update", id: "card01", patch: { title: "Ghost" } })).type).toBe("refused");

    expect((await live.run({ type: "card.restore", id: "card01" })).type).toBe("ack");
    const { cards, comments } = (await client.live(workspaceId)).snapshot;
    expect(cards).toHaveLength(1);
    expect(cards[0]).not.toHaveProperty("deletedAt");
    expect(comments[0]!.body).toBe("Keep me");
  });

  it("keeps the text from before a page is changed, and names the authors", async () => {
    const { client, workspaceId, id } = await signUp("Owner");
    const live = await client.live(workspaceId);
    await live.run({ type: "page.create", id: "page01", parentId: null, title: "Notes", pos: "a0", template: "meeting" });
    const doc = await client.document(workspaceId, "page01");
    await doc.until((t) => t.includes("Agenda"));
    const path = `/api/workspaces/${workspaceId}/pages/page01/versions`;

    doc.type("first edit");
    await pause(200);
    await client.call("POST", path);
    const { data } = await client.call("GET", path);
    expect(data.versions).toHaveLength(2);
    expect(data.versions[0].authors).toEqual([id]);
    expect(data.versions[1].authors).toEqual([]);

    await client.call("POST", path);
    expect((await client.call("GET", path)).data.versions).toHaveLength(2);
  });

  it("keeps history private to members, and writing it to editors", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    await (await owner.live(workspaceId)).run({ type: "page.create", id: "page01", parentId: null, title: "Notes", pos: "a0" });
    const path = `/api/workspaces/${workspaceId}/pages/page01/versions`;
    const viewer = await join(owner, workspaceId, "Viewer", "viewer");
    const stranger = await signUp("Stranger");
    expect((await viewer.client.call("GET", path)).status).toBe(200);
    expect((await viewer.client.call("POST", path)).status).toBe(403);
    expect((await stranger.client.call("GET", path)).status).toBe(404);
  });
});

describe("account control", () => {
  it("changes the password and signs out every other device", async () => {
    const { client } = await signUp("Owner");
    const phone = new Client();
    const { email } = (await client.call("GET", "/api/me")).data.me;
    await phone.call("POST", "/api/auth/login", { email, password: PASSWORD });

    expect((await client.call("POST", "/api/me/password", { current: "wrong password", password: "a brand new one" })).status).toBe(403);
    expect((await client.call("POST", "/api/me/password", { current: PASSWORD, password: "a brand new one" })).status).toBe(200);
    expect((await phone.call("GET", "/api/me")).status).toBe(401);
    expect((await client.call("GET", "/api/me")).status).toBe(200);
    expect((await phone.call("POST", "/api/auth/login", { email, password: "a brand new one" })).status).toBe(200);
  });

  it("deletes an account and the workspaces nobody else uses", async () => {
    const { client, workspaceId, id } = await signUp("Owner");
    await boardWithCard(client, workspaceId);
    const other = await signUp("Other");
    const shared = await other.client.call("POST", `/api/workspaces/${other.workspaceId}/invites`, { role: "editor" });
    await client.call("POST", `/api/invites/${shared.data.invite.token}/accept`, {});

    expect((await client.call("POST", "/api/me/delete", { current: PASSWORD })).status).toBe(200);
    expect((await client.call("GET", "/api/me")).status).toBe(401);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM workspaces WHERE id = ?").bind(workspaceId).first<{ n: number }>();
    expect(left!.n).toBe(0);
    expect((await other.client.live(other.workspaceId)).snapshot.members.map((m) => m.id)).not.toContain(id);
  });

  it("does not delete an account that would leave other people without an owner", async () => {
    const { client, workspaceId } = await signUp("Owner");
    await join(client, workspaceId, "Editor", "editor");
    expect((await client.call("POST", "/api/me/delete", { current: PASSWORD })).status).toBe(400);
    expect((await client.call("GET", "/api/me")).status).toBe(200);
  });
});

describe("limits", () => {
  it("disconnects a client that floods the workspace", async () => {
    const { client, workspaceId } = await signUp("Owner");
    const live = await client.live(workspaceId);
    for (let i = 0; i < 200; i++) live.ws.send(JSON.stringify({ type: "at", at: `p/${i}` }));
    await live.wait(() => live.closed === 4429);
  });

  it("tells a client that a page is too large instead of looping", async () => {
    const { client, workspaceId } = await signUp("Owner");
    await (await client.live(workspaceId)).run({ type: "page.create", id: "page01", parentId: null, title: "Big", pos: "a0" });
    const doc = await client.document(workspaceId, "page01");
    doc.type("x".repeat(8_100_000));
    for (let i = 0; i < 100 && doc.closed === null; i++) await pause(50);
    expect(doc.closed).toBe(4413);
  });
});
