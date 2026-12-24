import { describe, expect, it } from "vitest";
import { Client, join, signUp } from "./helpers";

describe("accounts", () => {
  it("signs up, logs out and logs in again", async () => {
    const client = new Client();
    const account = { name: "Rafi", email: "Rafi@Example.com", password: "a long password" };
    expect((await client.call("POST", "/api/auth/signup", account)).status).toBe(201);
    expect((await client.call("POST", "/api/auth/signup", account)).status).toBe(409);
    await client.call("POST", "/api/auth/logout");
    expect((await client.call("GET", "/api/me")).status).toBe(401);

    const wrong = await client.call("POST", "/api/auth/login", { ...account, password: "something else" });
    const unknown = await client.call("POST", "/api/auth/login", { email: "nobody@example.com", password: "something else" });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.data).toEqual(unknown.data);

    expect((await client.call("POST", "/api/auth/login", { email: "rafi@example.com", password: account.password })).status).toBe(200);
    expect((await client.call("GET", "/api/me")).data.me).toMatchObject({ name: "Rafi", isGuest: false });
  });

  it("locks an account for a while after ten wrong passwords", async () => {
    const client = new Client();
    const email = "locked@example.com";
    await client.call("POST", "/api/auth/signup", { name: "Mim", email, password: "a long password" });
    for (let i = 0; i < 10; i++) await client.call("POST", "/api/auth/login", { email, password: `guess ${i}` });
    expect((await client.call("POST", "/api/auth/login", { email, password: "a long password" })).status).toBe(429);
  });

  it("refuses writes and sockets that come from another site", async () => {
    const { client, workspaceId } = await signUp("Tania");
    const write = await client.call("POST", "/api/workspaces", { name: "X" }, { origin: "https://evil.test" });
    const socket = await client.socket(`/api/workspaces/${workspaceId}/live`, "https://evil.test");
    expect([write.status, socket.status]).toEqual([403, 403]);
  });

  it("keeps a guest's work when they create an account", async () => {
    const guest = new Client();
    const { data } = await guest.call("POST", "/api/auth/demo");
    const up = await guest.call("POST", "/api/me/upgrade", { name: "Nusrat", email: "nusrat@example.com", password: "a long password" });
    expect(up.status).toBe(200);
    const { data: after } = await guest.call("GET", "/api/me");
    expect(after.me).toMatchObject({ name: "Nusrat", isGuest: false });
    expect(after.workspaces[0].id).toBe(data.workspaceId);
  });
});

describe("membership", () => {
  it("hides a workspace from people who are not members", async () => {
    const { workspaceId } = await signUp("Owner");
    const { client: stranger } = await signUp("Stranger");
    expect((await stranger.socket(`/api/workspaces/${workspaceId}/live`)).status).toBe(404);
    expect((await stranger.call("PATCH", `/api/workspaces/${workspaceId}`, { name: "Mine" })).status).toBe(404);
  });

  it("lets only owners manage people", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    const editor = await join(owner, workspaceId, "Editor", "editor");
    expect((await editor.client.call("POST", `/api/workspaces/${workspaceId}/invites`, { role: "editor" })).status).toBe(403);
    expect((await editor.client.call("PATCH", `/api/workspaces/${workspaceId}/members/${editor.id}`, { role: "owner" })).status).toBe(403);
    expect((await owner.call("POST", `/api/workspaces/${workspaceId}/invites`, { role: "owner" })).status).toBe(400);
  });

  it("never leaves a workspace without an owner", async () => {
    const { client: owner, workspaceId, id } = await signUp("Owner");
    expect((await owner.call("PATCH", `/api/workspaces/${workspaceId}/members/${id}`, { role: "viewer" })).status).toBe(400);
    expect((await owner.call("DELETE", `/api/workspaces/${workspaceId}/members/${id}`)).status).toBe(400);
  });

  it("stops accepting an invite link that was turned off", async () => {
    const { client: owner, workspaceId } = await signUp("Owner");
    const { data } = await owner.call("POST", `/api/workspaces/${workspaceId}/invites`, { role: "viewer" });
    await owner.call("DELETE", `/api/workspaces/${workspaceId}/invites/${data.invite.token}`);
    expect((await new Client().call("POST", `/api/invites/${data.invite.token}/accept`, { name: "Late" })).status).toBe(404);
  });
});
