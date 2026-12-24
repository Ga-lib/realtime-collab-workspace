import type { Me } from "../shared/model";
import { randomId, sha256 } from "./ids";

const COOKIE = "__Host-session";
const LIFETIME_S = 30 * 86_400;

const attributes = "Path=/; HttpOnly; Secure; SameSite=Lax";

/** The browser keeps a random token. The database keeps only its hash. */
export async function startSession(db: D1Database, userId: string): Promise<string> {
  const token = randomId(40);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE userId = ? AND expiresAt < ?").bind(userId, Date.now()),
    db.prepare("INSERT INTO sessions (tokenHash, userId, expiresAt) VALUES (?, ?, ?)")
      .bind(await sha256(token), userId, Date.now() + LIFETIME_S * 1000),
  ]);
  return `${COOKIE}=${token}; Max-Age=${LIFETIME_S}; ${attributes}`;
}

function tokenFrom(request: Request): string | undefined {
  return request.headers.get("cookie")?.match(new RegExp(`(?:^|; )${COOKIE}=([0-9A-Za-z]+)`))?.[1];
}

export async function endSession(db: D1Database, request: Request): Promise<string> {
  const token = tokenFrom(request);
  if (token) await db.prepare("DELETE FROM sessions WHERE tokenHash = ?").bind(await sha256(token)).run();
  return `${COOKIE}=; Max-Age=0; ${attributes}`;
}

export async function currentUser(db: D1Database, request: Request): Promise<Me | null> {
  const token = tokenFrom(request);
  if (!token) return null;
  const row = await db
    .prepare(
      `SELECT u.id, u.name, u.email, u.color, u.isGuest FROM sessions s JOIN users u ON u.id = s.userId
       WHERE s.tokenHash = ? AND s.expiresAt > ?`,
    )
    .bind(await sha256(token), Date.now())
    .first<Omit<Me, "isGuest"> & { isGuest: number }>();
  return row && { ...row, isGuest: row.isGuest === 1 };
}
