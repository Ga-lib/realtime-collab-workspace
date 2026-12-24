import { DurableObject } from "cloudflare:workers";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const COST = { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 };
const MAX_FAILURES = 10;
const WINDOW_MS = 10 * 60_000;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, 32, COST, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/**
 * One object per email address. It does two jobs:
 * - it hashes passwords, because the free Worker CPU limit (10 ms) is too short for a safe hash
 *   while a Durable Object has 30 seconds;
 * - it counts failed sign-ins, so guessing one account is slow from any number of addresses.
 */
export class AccountGuard extends DurableObject<Env> {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await derive(password, salt);
    return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
  }

  /** `stored` is null for unknown addresses. The work is the same, so timing does not reveal them. */
  async verify(password: string, stored: string | null): Promise<"ok" | "wrong" | "locked"> {
    const failures = (await this.ctx.storage.get<number[]>("failures")) ?? [];
    const recent = failures.filter((t) => t > Date.now() - WINDOW_MS);
    if (recent.length >= MAX_FAILURES) return "locked";
    // Count the attempt before the slow hash, so parallel guesses cannot slip past the limit.
    await this.ctx.storage.put("failures", [...recent, Date.now()]);
    await this.ctx.storage.setAlarm(Date.now() + WINDOW_MS);

    const [, salt, key] = (stored ?? "").split("$");
    const expected = Buffer.from(key ?? "", "base64");
    const actual = await derive(password, salt ? Buffer.from(salt, "base64") : randomBytes(16));
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return "wrong";
    await this.ctx.storage.deleteAll();
    return "ok";
  }

  /** After a password reset the old wrong guesses no longer matter. */
  async unlock(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
