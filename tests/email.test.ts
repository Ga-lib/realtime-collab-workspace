import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plainName } from "../src/worker/mail";
import { Client, pause, signUp } from "./helpers";

interface Sent {
  to: string;
  subject: string;
  text: string;
}

const secrets = env as unknown as Record<string, string | undefined>;
let sent: Sent[] = [];
let accept = true;
let lastId = "";

beforeEach(() => {
  sent = [];
  accept = true;
  secrets.MAIL_SCRIPT_URL = "https://script.example/exec";
  // Does what scripts/gmail-sender.gs does: takes the id and collects the email.
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    lastId = init!.body as string;
    if (!accept) return new Response("<html>Service invoked too many times</html>");
    sent.push((await new Client().call("GET", `/api/outbox/${lastId}`)).data as Sent);
    return new Response('{"sent":true}');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete secrets.MAIL_SCRIPT_URL;
});

const emailOf = async (client: Client): Promise<string> => (await client.call("GET", "/api/me")).data.me.email;

async function resetToken(email: string): Promise<string> {
  await new Client().call("POST", "/api/auth/forgot", { email });
  for (let i = 0; i < 40 && sent.length === 0; i++) await pause(25);
  return sent.at(-1)!.text.match(/\/reset#(\w+)/)![1]!;
}

describe("password reset", () => {
  it("sets a new password once and signs out every device", async () => {
    const { client } = await signUp("Owner");
    const email = await emailOf(client);
    const token = await resetToken(email);
    expect(sent[0]!.to).toBe(email);

    const fresh = new Client();
    expect((await fresh.call("POST", "/api/auth/reset", { token, password: "short" })).status).toBe(400);
    expect((await fresh.call("POST", "/api/auth/reset", { token, password: "a completely new one" })).status).toBe(200);
    expect((await fresh.call("GET", "/api/me")).data.me.email).toBe(email);
    expect((await client.call("GET", "/api/me")).status).toBe(401);
    expect((await fresh.call("POST", "/api/auth/reset", { token, password: "another one again" })).status).toBe(400);
    expect((await new Client().call("POST", "/api/auth/login", { email, password: "a completely new one" })).status).toBe(200);
  });

  it("answers the same for unknown addresses and sends nothing", async () => {
    const { client } = await signUp("Owner");
    const known = await new Client().call("POST", "/api/auth/forgot", { email: await emailOf(client) });
    await pause(200);
    const before = sent.length;
    const unknown = await new Client().call("POST", "/api/auth/forgot", { email: "nobody@example.com" });
    await pause(200);
    expect(unknown).toEqual(known);
    expect(sent.length).toBe(before);
  });

  it("refuses an expired link", async () => {
    const { client } = await signUp("Owner");
    const token = await resetToken(await emailOf(client));
    await env.DB.prepare("UPDATE password_resets SET expiresAt = 1").run();
    expect((await new Client().call("POST", "/api/auth/reset", { token, password: "a completely new one" })).status).toBe(400);
  });

  it("sends at most five resets a day to one person", async () => {
    const { client } = await signUp("Owner");
    const email = await emailOf(client);
    for (let i = 0; i < 8; i++) {
      await new Client().call("POST", "/api/auth/forgot", { email });
      await pause(60);
    }
    expect(sent.length).toBe(5);
  });
});

describe("email invites", () => {
  it("sends an invite that works for one person", async () => {
    const { client, workspaceId } = await signUp("Owner");
    const made = await client.call("POST", `/api/workspaces/${workspaceId}/invites`, { role: "editor", email: "Friend@Example.com" });
    expect(made.data.invite.email).toBe("friend@example.com");
    const token = sent[0]!.text.match(/\/join\/(\w+)/)![1]!;
    expect((await new Client().call("POST", `/api/invites/${token}/accept`, { name: "Friend" })).status).toBe(200);
    expect((await new Client().call("POST", `/api/invites/${token}/accept`, { name: "Second" })).status).toBe(404);
  });

  it("does not let guests send email, and caps everyone else", async () => {
    const guest = new Client();
    const demo = (await guest.call("POST", "/api/auth/demo")).data.workspaceId;
    expect((await guest.call("POST", `/api/workspaces/${demo}/invites`, { role: "editor", email: "a@example.com" })).status).toBe(403);
    const { client, workspaceId } = await signUp("Owner");
    const results: number[] = [];
    for (let i = 0; i < 16; i++) results.push((await client.call("POST", `/api/workspaces/${workspaceId}/invites`, { role: "viewer", email: `p${i}@example.com` })).status);
    expect(results.filter((s) => s === 201)).toHaveLength(15);
    expect(results.at(-1)).toBe(429);
  });

  it("leaves no invite behind when the email is refused", async () => {
    accept = false;
    const { client, workspaceId } = await signUp("Owner");
    expect((await client.call("POST", `/api/workspaces/${workspaceId}/invites`, { role: "viewer", email: "x@example.com" })).status).toBe(400);
    expect((await client.call("GET", `/api/workspaces/${workspaceId}/invites`)).data.invites).toEqual([]);
  });

  it("removes links from names", () => {
    expect(plainName("Win at https://spam.example/now")).toBe("Win at https spam example now");
  });
});

describe("the outbox", () => {
  it("hands out an email once, and only for its own id", async () => {
    const { client } = await signUp("Owner");
    await resetToken(await emailOf(client));
    expect((await new Client().call("GET", `/api/outbox/${lastId}`)).status).toBe(404);
    expect((await new Client().call("GET", `/api/outbox/${"a".repeat(40)}`)).status).toBe(404);
  });

  it("keeps nothing after a failure", async () => {
    accept = false;
    const { client, workspaceId } = await signUp("Owner");
    await client.call("POST", `/api/workspaces/${workspaceId}/invites`, { role: "viewer", email: "x@example.com" });
    expect((await new Client().call("GET", `/api/outbox/${lastId}`)).status).toBe(404);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM outbox").first<{ n: number }>())!.n).toBe(0);
  });
});

it("hides email features when no script is set", async () => {
  delete secrets.MAIL_SCRIPT_URL;
  const client = new Client();
  expect((await client.call("GET", "/api/config")).data).toEqual({ email: false });
  expect((await client.call("POST", "/api/auth/forgot", { email: "a@example.com" })).status).toBe(400);
});
