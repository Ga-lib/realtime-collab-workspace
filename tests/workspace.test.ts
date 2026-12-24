import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Card, Change, Notification } from "../src/shared/model";
import { Client, join, signUp, type Live } from "./helpers";

const rows = <T>(live: Live, kind: Change["kind"]): T[] =>
  live.messages.flatMap((m) => (m.type === "changes" ? m.changes : [])).flatMap((c) => (c.kind === kind && "row" in c ? [c.row as T] : []));

async function boardWithCard(live: Live) {
  await live.run({ type: "board.create", id: "board1", title: "Launch", pos: "a0" });
  const [column] = rows<{ id: string }>(live, "column");
  await live.run({ type: "card.create", id: "card01", boardId: "board1", columnId: column!.id, title: "Write copy", pos: "a0" });
  return rows<{ id: string }>(live, "column").map((c) => c.id);
}

describe("live workspace", () => {
  it("sends a card move to everyone and keeps it", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    const { client: other } = await join(owner, workspaceId, "Other", "editor");
    const [a, b] = [await owner.live(workspaceId), await other.live(workspaceId)];
    const columns = await boardWithCard(a);

    await a.run({ type: "card.update", id: "card01", patch: { columnId: columns[2], pos: "a5" } });
    await b.wait(() => rows<Card>(b, "card").at(-1)?.columnId === columns[2]);

    const later = await other.live(workspaceId);
    expect(later.snapshot.cards[0]).toMatchObject({ id: "card01", columnId: columns[2], pos: "a5" });
  });

  it("applies a command once when a client sends it twice", async () => {
    const { client, workspaceId } = await signUp("Owner");
    const live = await client.live(workspaceId);
    await boardWithCard(live);
    await boardWithCard(live);
    const { cards, columns } = (await client.live(workspaceId)).snapshot;
    expect([cards.length, columns.length]).toEqual([1, 3]);
  });

  it("enforces roles on the server", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    const a = await owner.live(workspaceId);
    await boardWithCard(a);
    const comment = { type: "comment.create", targetType: "card", targetId: "card01", threadId: null, body: "Hi", mentions: [] as string[], anchor: null, quote: null } as const;

    const viewer = await (await join(owner, workspaceId, "Viewer", "viewer")).client.live(workspaceId);
    expect((await viewer.run({ ...comment, id: "note01" })).type).toBe("refused");
    expect((await viewer.run({ type: "card.delete", id: "card01" })).type).toBe("refused");

    const commenter = await (await join(owner, workspaceId, "Commenter", "commenter")).client.live(workspaceId);
    expect((await commenter.run({ ...comment, id: "note02" })).type).toBe("ack");
    expect((await commenter.run({ type: "card.update", id: "card01", patch: { title: "No" } })).type).toBe("refused");
    expect((await a.run({ type: "comment.update", id: "note02", body: "Changed" })).type).toBe("refused");
  });

  it("changes a role on open connections and disconnects removed members", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    const member = await join(owner, workspaceId, "Member", "viewer");
    const live = await member.client.live(workspaceId);
    expect((await live.run({ type: "page.create", id: "page01", parentId: null, title: "A", pos: "a0" })).type).toBe("refused");

    await owner.call("PATCH", `/api/workspaces/${workspaceId}/members/${member.id}`, { role: "editor" });
    await live.until((m) => m.type === "role" && m.role === "editor");
    expect((await live.run({ type: "page.create", id: "page01", parentId: null, title: "A", pos: "a0" })).type).toBe("ack");

    await owner.call("DELETE", `/api/workspaces/${workspaceId}/members/${member.id}`);
    await live.wait(() => live.closed === 4403);
  });

  it("notifies the right person about mentions, assignments and replies", async () => {
    const { client: owner, workspaceId, id: ownerId } = await signUp("Owner");
    const mim = await join(owner, workspaceId, "Mim", "editor");
    const tareq = await join(owner, workspaceId, "Tareq", "editor");
    const [a, b, c] = [await owner.live(workspaceId), await mim.client.live(workspaceId), await tareq.client.live(workspaceId)];
    await boardWithCard(a);

    await a.run({ type: "card.update", id: "card01", patch: { assigneeId: mim.id } });
    await a.run({ type: "comment.create", id: "note01", targetType: "card", targetId: "card01", threadId: null, body: "@Mim look", mentions: [mim.id, "stranger1"], anchor: null, quote: null });
    await b.run({ type: "comment.create", id: "note02", targetType: "card", targetId: "card01", threadId: "note01", body: "Done", mentions: [], anchor: null, quote: null });

    await b.wait(() => rows(b, "notification").length >= 2);
    await a.wait(() => rows(a, "notification").length >= 1);
    expect(rows<Notification>(b, "notification").map((n) => n.kind)).toEqual(["assigned", "mention"]);
    expect(rows<Notification>(a, "notification")).toMatchObject([{ kind: "reply", userId: ownerId, actorId: mim.id }]);
    expect(rows(c, "notification")).toEqual([]);
  });

  it("deletes a page with its sub-pages and restores them together", async () => {
    const { client, workspaceId } = await signUp("Owner");
    const live = await client.live(workspaceId);
    await live.run({ type: "page.create", id: "parent", parentId: null, title: "Parent", pos: "a0" });
    await live.run({ type: "page.create", id: "child1", parentId: "parent", title: "Child", pos: "a0" });
    expect((await live.run({ type: "page.update", id: "parent", patch: { parentId: "child1" } })).type).toBe("refused");

    await live.run({ type: "page.delete", id: "parent" });
    expect((await client.live(workspaceId)).snapshot.pages.every((p) => p.deletedAt)).toBe(true);
    await live.run({ type: "page.restore", id: "parent" });
    expect((await client.live(workspaceId)).snapshot.pages.every((p) => p.deletedAt === null)).toBe(true);
  });

  it("refuses values that are not allowed", async () => {
    const { client, workspaceId } = await signUp("Owner");
    const live = await client.live(workspaceId);
    const columns = await boardWithCard(live);
    const bad = [
      { type: "card.update", id: "card01", patch: { createdBy: "someone" } },
      { type: "card.update", id: "card01", patch: { priority: "extreme" } },
      { type: "card.update", id: "card01", patch: { assigneeId: "stranger1" } },
      { type: "card.create", id: "card02", boardId: "board9", columnId: columns[0], title: "X", pos: "a0" },
    ];
    for (const command of bad) expect((await live.run(command as never)).type).toBe("refused");
  });
});

describe("demo workspace", () => {
  it("is removed after a week, unless the guest made an account", async () => {
    const guest = new Client();
    const kept = new Client();
    const demo = (await guest.call("POST", "/api/auth/demo")).data.workspaceId;
    const saved = (await kept.call("POST", "/api/auth/demo")).data.workspaceId;
    await kept.call("POST", "/api/me/upgrade", { name: "Keep", email: "keep@example.com", password: "a long password" });
    expect((await guest.live(demo)).snapshot.cards).toHaveLength(6);

    await runDurableObjectAlarm(env.WORKSPACES.getByName(demo));
    await runDurableObjectAlarm(env.WORKSPACES.getByName(saved));
    expect((await guest.call("GET", "/api/me")).data.workspaces ?? []).toEqual([]);
    expect((await kept.live(saved)).snapshot.cards).toHaveLength(6);
  });
});
