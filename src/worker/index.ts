import { Hono, type Context } from "hono";
import * as v from "valibot";
import { PEOPLE_COLORS, type Invite, type Me, type WorkspaceSummary } from "../shared/model";
import { can, ROLES, type Action, type Role } from "../shared/roles";
import { demoContent } from "./demo";
import { randomId, sha256 } from "./ids";
import { withLiveUser } from "./live-user";
import { canSendMail, DAILY, plainName, sendMail, takeMail, takeQuota } from "./mail";
import { findMember } from "./members";
import { currentUser, endSession, startSession } from "./session";

export { AccountGuard } from "./account-guard";
export { DocumentRoom } from "./document-room";
export { WorkspaceRoom } from "./workspace-room";

type App = { Bindings: Env; Variables: { me: Me } };
type Ctx = Context<App>;

const INVITE_LIFETIME_MS = 7 * 86_400_000;
const MAX_WORKSPACES = 20;
const RESET_LIFETIME_MS = 60 * 60_000;

class HttpError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 429, message: string) {
    super(message);
  }
}

const name = v.pipe(v.string("Enter a name."), v.trim(), v.minLength(1, "Enter a name."), v.maxLength(60, "Use 60 characters or fewer."));
const email = v.pipe(v.string("Enter an email address."), v.trim(), v.toLowerCase(), v.email("Enter a valid email address."), v.maxLength(200));
const password = v.pipe(v.string("Enter a password."), v.minLength(10, "Use at least 10 characters for the password."), v.maxLength(200));

async function read<S extends v.GenericSchema>(c: Ctx, schema: S): Promise<v.InferOutput<S>> {
  const result = v.safeParse(schema, await c.req.json().catch(() => ({})));
  if (!result.success) throw new HttpError(400, result.issues[0].message);
  return result.output;
}

async function limit(limiter: RateLimit, key: string) {
  const { success } = await limiter.limit({ key });
  if (!success) throw new HttpError(429, "Too many requests. Wait a minute and try again.");
}

const address = (c: Ctx) => c.req.header("cf-connecting-ip") ?? "local";

/** Checks membership in the database on every request, so a removed member loses access at once. */
async function authorize(c: Ctx, workspaceId: string, action: Action): Promise<Role> {
  const member = await findMember(c.env.DB, workspaceId, c.get("me").id);
  if (!member) throw new HttpError(404, "This workspace does not exist, or you are not a member.");
  if (!can(member.role, action)) throw new HttpError(403, "Your role does not allow that.");
  return member.role;
}

function newUser(fields: { name: string; email: string | null; password: string | null }) {
  const id = randomId();
  const color = crypto.getRandomValues(new Uint8Array(1))[0]! % PEOPLE_COLORS;
  return {
    id,
    insert: (db: D1Database) =>
      db.prepare("INSERT INTO users (id, name, email, password, color, isGuest, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id, fields.name, fields.email, fields.password, color, fields.email ? 0 : 1, Date.now()),
  };
}

function newWorkspace(title: string, ownerId: string) {
  const id = randomId();
  return {
    id,
    inserts: (db: D1Database) => [
      db.prepare("INSERT INTO workspaces (id, name, createdAt) VALUES (?, ?, ?)").bind(id, title, Date.now()),
      db.prepare("INSERT INTO members (workspaceId, userId, role, joinedAt) VALUES (?, ?, 'owner', ?)").bind(id, ownerId, Date.now()),
    ],
  };
}

const isTaken = (error: unknown) => String(error).includes("UNIQUE constraint failed: users.email");

const app = new Hono<App>();

app.onError((error, c) => {
  if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
  console.error("Request failed", c.req.method, c.req.path, error);
  return c.json({ error: "Something went wrong. Try again." }, 500);
});

app.use("/api/*", async (c, next) => {
  // Cookies are sent by other sites' WebSockets too, so both sockets and writes must come from our own pages.
  const isSocket = c.req.header("upgrade")?.toLowerCase() === "websocket";
  if (c.req.method !== "GET" || isSocket) {
    if (c.req.header("origin") !== new URL(c.req.url).origin) throw new HttpError(403, "This request came from another site.");
  }
  await limit(c.env.API_LIMITER, address(c));
  await next();
  if (!isSocket) c.header("cache-control", "no-store");
});

app.get("/api/health", (c) => c.json({ ok: true }));

/** Tells the client which optional parts are switched on. */
app.get("/api/config", (c) => c.json({ email: canSendMail(c.env) }));

/** The Gmail script collects an email here, with an id that only it was given. */
app.get("/api/outbox/:id", async (c) => {
  const mail = await takeMail(c.env.DB, c.req.param("id"));
  if (!mail) throw new HttpError(404, "There is no such email.");
  return c.json(mail);
});

// Accounts

app.post("/api/auth/signup", async (c) => {
  await limit(c.env.AUTH_LIMITER, address(c));
  const input = await read(c, v.object({ name, email, password }));
  const hash = await c.env.ACCOUNTS.getByName(input.email).hash(input.password);
  const user = newUser({ name: input.name, email: input.email, password: hash });
  const workspace = newWorkspace(`${input.name}'s workspace`.slice(0, 60), user.id);
  try {
    await c.env.DB.batch([user.insert(c.env.DB), ...workspace.inserts(c.env.DB)]);
  } catch (error) {
    if (isTaken(error)) throw new HttpError(409, "That email already has an account. Log in instead.");
    throw error;
  }
  c.header("set-cookie", await startSession(c.env.DB, user.id));
  return c.json({ workspaceId: workspace.id }, 201);
});

app.post("/api/auth/login", async (c) => {
  await limit(c.env.AUTH_LIMITER, address(c));
  const input = await read(c, v.object({ email, password: v.pipe(v.string("Enter a password."), v.maxLength(200)) }));
  const user = await c.env.DB.prepare("SELECT id, password FROM users WHERE email = ?").bind(input.email).first<{ id: string; password: string }>();
  const result = await c.env.ACCOUNTS.getByName(input.email).verify(input.password, user?.password ?? null);
  if (result === "locked") throw new HttpError(429, "Too many wrong passwords. Wait 10 minutes and try again.");
  if (result === "wrong" || !user) throw new HttpError(401, "The email or password is wrong.");
  c.header("set-cookie", await startSession(c.env.DB, user.id));
  return c.json({ ok: true });
});

async function sendResetLink(env: Env, address: string, origin: string): Promise<void> {
  const user = await env.DB.prepare("SELECT id, name FROM users WHERE email = ?").bind(address).first<{ id: string; name: string }>();
  if (!user || !(await takeQuota(env.DB, `reset:${user.id}`, DAILY.resetsPerPerson)) || !(await takeQuota(env.DB, "all", DAILY.all))) return;
  const token = randomId(40);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM password_resets WHERE expiresAt < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO password_resets (tokenHash, userId, expiresAt) VALUES (?, ?, ?)")
      .bind(await sha256(token), user.id, Date.now() + RESET_LIFETIME_MS),
  ]);
  await sendMail(env, {
    to: address,
    subject: "Choose a new Boithok password",
    lines: [
      `Hi ${plainName(user.name)},`,
      "Someone asked for a new password for your Boithok account. If it was you, use the button below within one hour.",
      "If it was not you, ignore this email. Your password stays the same.",
    ],
    // The token sits after the #, so it never reaches a server log.
    button: { label: "Choose a new password", url: `${origin}/reset#${token}` },
  });
}

app.post("/api/auth/forgot", async (c) => {
  await limit(c.env.AUTH_LIMITER, address(c));
  if (!canSendMail(c.env)) throw new HttpError(400, "Password reset is not available here.");
  const input = await read(c, v.object({ email }));
  // The answer is the same and just as fast for unknown addresses, so nobody can test who has an account.
  c.executionCtx.waitUntil(sendResetLink(c.env, input.email, new URL(c.req.url).origin));
  return c.json({ ok: true });
});

app.post("/api/auth/reset", async (c) => {
  await limit(c.env.AUTH_LIMITER, address(c));
  const input = await read(c, v.object({ token: v.string(), password }));
  const reset = await c.env.DB.prepare("DELETE FROM password_resets WHERE tokenHash = ? AND expiresAt > ? RETURNING userId")
    .bind(await sha256(input.token), Date.now()).first<{ userId: string }>();
  const user = reset && (await c.env.DB.prepare("SELECT id, email FROM users WHERE id = ?").bind(reset.userId).first<{ id: string; email: string }>());
  if (!user) throw new HttpError(400, "This link has expired or was already used. Ask for a new one.");
  const guard = c.env.ACCOUNTS.getByName(user.email);
  const hash = await guard.hash(input.password);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password = ? WHERE id = ?").bind(hash, user.id),
    c.env.DB.prepare("DELETE FROM sessions WHERE userId = ?").bind(user.id),
    c.env.DB.prepare("DELETE FROM password_resets WHERE userId = ?").bind(user.id),
  ]);
  await guard.unlock();
  c.header("set-cookie", await startSession(c.env.DB, user.id));
  return c.json({ ok: true });
});

app.post("/api/auth/logout", async (c) => {
  c.header("set-cookie", await endSession(c.env.DB, c.req.raw));
  return c.json({ ok: true });
});

app.post("/api/auth/demo", async (c) => {
  await limit(c.env.AUTH_LIMITER, address(c));
  const user = newUser({ name: "Guest", email: null, password: null });
  const workspace = newWorkspace("Book fair", user.id);
  await c.env.DB.batch([user.insert(c.env.DB), ...workspace.inserts(c.env.DB)]);
  await c.env.WORKSPACES.getByName(workspace.id).seed(workspace.id, user.id, demoContent(user.id));
  c.header("set-cookie", await startSession(c.env.DB, user.id));
  return c.json({ workspaceId: workspace.id }, 201);
});

// Invitations can be opened before signing in.

interface InviteRow {
  workspaceId: string;
  name: string;
  role: Role;
}

async function findInvite(c: Ctx): Promise<InviteRow> {
  const invite = await c.env.DB
    .prepare("SELECT i.workspaceId, i.role, w.name FROM invites i JOIN workspaces w ON w.id = i.workspaceId WHERE i.token = ? AND i.expiresAt > ?")
    .bind(c.req.param("token") ?? "", Date.now())
    .first<InviteRow>();
  if (!invite) throw new HttpError(404, "This invite link has expired or was turned off. Ask for a new one.");
  return invite;
}

app.get("/api/invites/:token", async (c) => {
  const { name: workspace, role } = await findInvite(c);
  return c.json({ workspace, role });
});

app.post("/api/invites/:token/accept", async (c) => {
  await limit(c.env.AUTH_LIMITER, address(c));
  const invite = await findInvite(c);
  let me = await currentUser(c.env.DB, c.req.raw);
  if (!me) {
    const input = await read(c, v.object({ name }));
    const user = newUser({ name: input.name, email: null, password: null });
    await user.insert(c.env.DB).run();
    c.header("set-cookie", await startSession(c.env.DB, user.id));
    me = { id: user.id, name: input.name, email: null, isGuest: true, color: 0 };
  }
  // Someone who is already a member keeps the role they have.
  await c.env.DB.prepare("INSERT OR IGNORE INTO members (workspaceId, userId, role, joinedAt) VALUES (?, ?, ?, ?)")
    .bind(invite.workspaceId, me.id, invite.role, Date.now()).run();
  // An invite sent by email is for one person.
  await c.env.DB.prepare("DELETE FROM invites WHERE token = ? AND email IS NOT NULL").bind(c.req.param("token")).run();
  await c.env.WORKSPACES.getByName(invite.workspaceId).memberChanged(invite.workspaceId, me.id);
  return c.json({ workspaceId: invite.workspaceId });
});

// Everything below needs a session.

app.use("/api/*", async (c, next) => {
  const me = await currentUser(c.env.DB, c.req.raw);
  if (!me) throw new HttpError(401, "Log in to continue.");
  c.set("me", me);
  await next();
});

const listWorkspaces = async (db: D1Database, userId: string) =>
  (await db
    .prepare("SELECT w.id, w.name, m.role FROM members m JOIN workspaces w ON w.id = m.workspaceId WHERE m.userId = ? ORDER BY m.joinedAt")
    .bind(userId)
    .all<WorkspaceSummary>()).results;

app.get("/api/me", async (c) => c.json({ me: c.get("me"), workspaces: await listWorkspaces(c.env.DB, c.get("me").id) }));

app.patch("/api/me", async (c) => {
  const input = await read(c, v.object({ name }));
  const { id } = c.get("me");
  await c.env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(input.name, id).run();
  const workspaces = await listWorkspaces(c.env.DB, id);
  await Promise.all(workspaces.map((w) => c.env.WORKSPACES.getByName(w.id).memberChanged(w.id, id)));
  return c.json({ ok: true });
});

app.post("/api/me/upgrade", async (c) => {
  await limit(c.env.AUTH_LIMITER, address(c));
  const me = c.get("me");
  if (!me.isGuest) throw new HttpError(400, "You already have an account.");
  const input = await read(c, v.object({ name, email, password }));
  const hash = await c.env.ACCOUNTS.getByName(input.email).hash(input.password);
  try {
    await c.env.DB.prepare("UPDATE users SET name = ?, email = ?, password = ?, isGuest = 0 WHERE id = ? AND isGuest = 1")
      .bind(input.name, input.email, hash, me.id).run();
  } catch (error) {
    if (isTaken(error)) throw new HttpError(409, "That email already has an account.");
    throw error;
  }
  const workspaces = await listWorkspaces(c.env.DB, me.id);
  await Promise.all(workspaces.map((w) => c.env.WORKSPACES.getByName(w.id).memberChanged(w.id, me.id)));
  return c.json({ ok: true });
});

/** Asks for the current password before a change that could lock the owner out. */
async function confirmPassword(c: Ctx, given: string): Promise<void> {
  const me = c.get("me");
  if (me.isGuest) throw new HttpError(400, "Guests do not have a password.");
  await limit(c.env.AUTH_LIMITER, address(c));
  const row = await c.env.DB.prepare("SELECT password FROM users WHERE id = ?").bind(me.id).first<{ password: string }>();
  const result = await c.env.ACCOUNTS.getByName(me.email!).verify(given, row?.password ?? null);
  if (result === "locked") throw new HttpError(429, "Too many wrong passwords. Wait 10 minutes and try again.");
  if (result === "wrong") throw new HttpError(403, "The current password is wrong.");
}

const currentPassword = v.pipe(v.string("Enter your current password."), v.maxLength(200));

app.post("/api/me/password", async (c) => {
  const input = await read(c, v.object({ current: currentPassword, password }));
  await confirmPassword(c, input.current);
  const me = c.get("me");
  const hash = await c.env.ACCOUNTS.getByName(me.email!).hash(input.password);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password = ? WHERE id = ?").bind(hash, me.id),
    c.env.DB.prepare("DELETE FROM sessions WHERE userId = ?").bind(me.id),
  ]);
  c.header("set-cookie", await startSession(c.env.DB, me.id));
  return c.json({ ok: true });
});

app.post("/api/me/sign-out-others", async (c) => {
  const me = c.get("me");
  await c.env.DB.prepare("DELETE FROM sessions WHERE userId = ?").bind(me.id).run();
  c.header("set-cookie", await startSession(c.env.DB, me.id));
  return c.json({ ok: true });
});

app.post("/api/me/delete", async (c) => {
  const input = await read(c, v.object({ current: currentPassword }));
  await confirmPassword(c, input.current);
  const me = c.get("me");
  const { results } = await c.env.DB
    .prepare(
      `SELECT w.id, w.name, m.role, (SELECT COUNT(*) FROM members x WHERE x.workspaceId = w.id) AS people,
         (SELECT COUNT(*) FROM members x WHERE x.workspaceId = w.id AND x.role = 'owner') AS owners
       FROM members m JOIN workspaces w ON w.id = m.workspaceId WHERE m.userId = ?`,
    )
    .bind(me.id)
    .all<{ id: string; name: string; role: Role; people: number; owners: number }>();
  const stuck = results.find((w) => w.role === "owner" && w.owners === 1 && w.people > 1);
  if (stuck) throw new HttpError(400, `Other people use "${stuck.name}". Make one of them an owner, or delete that workspace first.`);
  const alone = results.filter((w) => w.people === 1);
  await c.env.DB.batch([
    ...alone.map((w) => c.env.DB.prepare("DELETE FROM workspaces WHERE id = ?").bind(w.id)),
    c.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(me.id),
  ]);
  await Promise.all(
    results.map((w) => {
      const room = c.env.WORKSPACES.getByName(w.id);
      return w.people === 1 ? room.destroy(w.id) : room.memberChanged(w.id, me.id);
    }),
  );
  c.header("set-cookie", await endSession(c.env.DB, c.req.raw));
  return c.json({ ok: true });
});

app.post("/api/workspaces", async (c) => {
  const input = await read(c, v.object({ name }));
  const me = c.get("me");
  if ((await listWorkspaces(c.env.DB, me.id)).length >= MAX_WORKSPACES) {
    throw new HttpError(400, `You can be in up to ${MAX_WORKSPACES} workspaces.`);
  }
  const workspace = newWorkspace(input.name, me.id);
  await c.env.DB.batch(workspace.inserts(c.env.DB));
  return c.json({ workspaceId: workspace.id }, 201);
});

app.patch("/api/workspaces/:id", async (c) => {
  const id = c.req.param("id");
  await authorize(c, id, "manage");
  const input = await read(c, v.object({ name }));
  await c.env.DB.prepare("UPDATE workspaces SET name = ? WHERE id = ?").bind(input.name, id).run();
  await c.env.WORKSPACES.getByName(id).renamed(input.name);
  return c.json({ ok: true });
});

app.delete("/api/workspaces/:id", async (c) => {
  const id = c.req.param("id");
  await authorize(c, id, "manage");
  await c.env.DB.prepare("DELETE FROM workspaces WHERE id = ?").bind(id).run();
  await c.env.WORKSPACES.getByName(id).destroy(id);
  return c.json({ ok: true });
});

app.get("/api/workspaces/:id/invites", async (c) => {
  const id = c.req.param("id");
  await authorize(c, id, "manage");
  const { results } = await c.env.DB
    .prepare("SELECT token, email, role, createdAt, expiresAt FROM invites WHERE workspaceId = ? AND expiresAt > ? ORDER BY createdAt DESC")
    .bind(id, Date.now()).all<Invite>();
  return c.json({ invites: results });
});

app.post("/api/workspaces/:id/invites", async (c) => {
  const id = c.req.param("id");
  await authorize(c, id, "manage");
  const input = await read(c, v.object({ role: v.picklist(["editor", "commenter", "viewer"], "Choose a role."), email: v.optional(email) }));
  const me = c.get("me");
  if (input.email) {
    if (!canSendMail(c.env)) throw new HttpError(400, "Email invites are not available here. Copy a link instead.");
    if (me.isGuest) throw new HttpError(403, "Create an account first. Guests can invite people with a link.");
    const allowed = (await takeQuota(c.env.DB, `invites:${me.id}`, DAILY.invitesPerPerson)) &&
      (await takeQuota(c.env.DB, "invites", DAILY.invites)) && (await takeQuota(c.env.DB, "all", DAILY.all));
    if (!allowed) throw new HttpError(429, "Today's email invites are used up. Copy a link instead.");
  }
  const now = Date.now();
  const invite: Invite = { token: randomId(32), email: input.email ?? null, role: input.role, createdAt: now, expiresAt: now + INVITE_LIFETIME_MS };
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM invites WHERE workspaceId = ? AND expiresAt < ?").bind(id, now),
    c.env.DB.prepare("INSERT INTO invites (token, workspaceId, email, role, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(invite.token, id, invite.email, invite.role, invite.createdAt, invite.expiresAt),
  ]);
  if (invite.email) {
    const workspace = await c.env.DB.prepare("SELECT name FROM workspaces WHERE id = ?").bind(id).first<{ name: string }>();
    const sent = await sendMail(c.env, {
      to: invite.email,
      subject: `${plainName(me.name)} invited you to a Boithok workspace`,
      lines: [
        `${plainName(me.name)} invited you to the workspace "${plainName(workspace?.name ?? "")}" on Boithok, a shared place for documents and task boards.`,
        "The button works once, for 7 days. If you do not know this person, ignore this email.",
      ],
      button: { label: "Join the workspace", url: `${new URL(c.req.url).origin}/join/${invite.token}` },
    });
    if (!sent) {
      await c.env.DB.prepare("DELETE FROM invites WHERE token = ?").bind(invite.token).run();
      throw new HttpError(400, "The email could not be sent. Check the address, or copy a link instead.");
    }
  }
  return c.json({ invite }, 201);
});

app.delete("/api/workspaces/:id/invites/:token", async (c) => {
  const id = c.req.param("id");
  await authorize(c, id, "manage");
  await c.env.DB.prepare("DELETE FROM invites WHERE workspaceId = ? AND token = ?").bind(id, c.req.param("token")).run();
  return c.json({ ok: true });
});

// The condition is inside the statement, so two owners cannot remove each other at the same moment.
const NOT_LAST_OWNER =
  "(role <> 'owner' OR (SELECT COUNT(*) FROM members WHERE workspaceId = ?1 AND role = 'owner') > 1)";

app.patch("/api/workspaces/:id/members/:userId", async (c) => {
  const { id, userId } = c.req.param();
  await authorize(c, id, "manage");
  const input = await read(c, v.object({ role: v.picklist(ROLES, "Choose a role.") }));
  if (!(await findMember(c.env.DB, id, userId))) throw new HttpError(404, "That person is not in this workspace.");
  const { meta } = await c.env.DB
    .prepare(`UPDATE members SET role = ?3 WHERE workspaceId = ?1 AND userId = ?2 AND (?3 = 'owner' OR ${NOT_LAST_OWNER})`)
    .bind(id, userId, input.role).run();
  if (meta.changes === 0) throw new HttpError(400, "A workspace needs at least one owner.");
  await c.env.WORKSPACES.getByName(id).memberChanged(id, userId);
  return c.json({ ok: true });
});

app.delete("/api/workspaces/:id/members/:userId", async (c) => {
  const { id, userId } = c.req.param();
  await authorize(c, id, userId === c.get("me").id ? "read" : "manage");
  const { meta } = await c.env.DB
    .prepare(`DELETE FROM members WHERE workspaceId = ?1 AND userId = ?2 AND ${NOT_LAST_OWNER}`)
    .bind(id, userId).run();
  if (meta.changes === 0) throw new HttpError(400, "A workspace needs at least one owner.");
  await c.env.WORKSPACES.getByName(id).memberChanged(id, userId);
  return c.json({ ok: true });
});

// Page history

app.get("/api/workspaces/:id/pages/:pageId/versions", async (c) => {
  const { id, pageId } = c.req.param();
  await authorize(c, id, "read");
  return c.json({ versions: await c.env.DOCUMENTS.getByName(`${id}/${pageId}`).versions() });
});

app.post("/api/workspaces/:id/pages/:pageId/versions", async (c) => {
  const { id, pageId } = c.req.param();
  await authorize(c, id, "edit");
  await c.env.DOCUMENTS.getByName(`${id}/${pageId}`).saveVersion();
  return c.json({ ok: true });
});

app.get("/api/workspaces/:id/pages/:pageId/versions/:version", async (c) => {
  const { id, pageId, version } = c.req.param();
  await authorize(c, id, "read");
  const data = await c.env.DOCUMENTS.getByName(`${id}/${pageId}`).version(Number(version) || 0);
  if (!data) throw new HttpError(404, "That version no longer exists.");
  return c.body(data, 200, { "content-type": "application/octet-stream" });
});

// Live connections

app.get("/api/workspaces/:id/live", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") throw new HttpError(400, "Expected a WebSocket.");
  const id = c.req.param("id");
  const role = await authorize(c, id, "read");
  return c.env.WORKSPACES.getByName(id).fetch(withLiveUser(c.req.raw, { userId: c.get("me").id, role, workspaceId: id }));
});

app.get("/api/workspaces/:id/pages/:pageId/live", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") throw new HttpError(400, "Expected a WebSocket.");
  const { id, pageId } = c.req.param();
  const role = await authorize(c, id, "read");
  if (!(await c.env.WORKSPACES.getByName(id).hasPage(pageId))) throw new HttpError(404, "That page does not exist.");
  return c.env.DOCUMENTS.getByName(`${id}/${pageId}`).fetch(
    withLiveUser(c.req.raw, { userId: c.get("me").id, role, workspaceId: id, pageId }),
  );
});

app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));

export default app;
