import { randomId, sha256 } from "./ids";

/** The address of the Gmail script in scripts/. Without it the app runs as before and hides everything that needs email. */
const scriptUrl = (env: Env): string | undefined => (env as Env & { MAIL_SCRIPT_URL?: string }).MAIL_SCRIPT_URL;

interface Mail {
  to: string;
  subject: string;
  /** Paragraphs of plain text. */
  lines: string[];
  button: { label: string; url: string };
}

/** Gmail allows a script 100 a day. Invites stop earlier, so password resets always have room. */
export const DAILY = { all: 90, invites: 60, invitesPerPerson: 15, resetsPerPerson: 5 };

/** Long enough for a slow start of the script. */
const PICKUP_MS = 60_000;

export const canSendMail = (env: Env): boolean => Boolean(scriptUrl(env));

/** Counts one email. Returns false when `who` has used up today's share. */
export async function takeQuota(db: D1Database, who: string, limit: number): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const row = await db
    .prepare(
      `INSERT INTO emails_sent (day, who, n) VALUES (?1, ?2, 1)
       ON CONFLICT (day, who) DO UPDATE SET n = n + 1 WHERE n < ?3 RETURNING n`,
    )
    .bind(day, who, limit)
    .first();
  if (row && who === "all") await db.prepare("DELETE FROM emails_sent WHERE day < ?").bind(day).run();
  return row !== null;
}

/**
 * Names are chosen by users and end up in mail to strangers. Without dots and slashes
 * they cannot turn into a link, so invites are useless for advertising.
 */
export const plainName = (name: string): string => name.replace(/[\p{C}]/gu, "").replace(/[.:/\\@]+/g, " ").replace(/\s+/g, " ").trim() || "Someone";

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function render({ to, subject, lines, button }: Mail) {
  return {
    to,
    subject,
    text: `${lines.join("\n\n")}\n\n${button.label}: ${button.url}\n`,
    html: `<!doctype html><html><body style="margin:0;padding:32px 20px;font:16px/1.5 system-ui,sans-serif;color:#17233b">
<div style="max-width:460px;margin:0 auto"><p style="font-size:20px;font-weight:700;margin:0 0 20px">Boithok</p>
${lines.map((l) => `<p style="margin:0 0 16px">${escape(l)}</p>`).join("\n")}
<p style="margin:24px 0"><a href="${escape(button.url)}" style="display:inline-block;padding:12px 22px;background:#17233b;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600">${escape(button.label)}</a></p>
</div></body></html>`,
  };
}

/**
 * Puts the email in the outbox and tells the script its id. The script then fetches it from here,
 * so it needs no shared password and never sends anything that did not come from this app.
 */
export async function sendMail(env: Env, mail: Mail): Promise<boolean> {
  const id = randomId(40);
  const idHash = await sha256(id);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM outbox WHERE expiresAt < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO outbox (idHash, mail, expiresAt) VALUES (?, ?, ?)").bind(idHash, JSON.stringify(render(mail)), Date.now() + PICKUP_MS),
  ]);
  try {
    const response = await fetch(scriptUrl(env)!, { method: "POST", headers: { "content-type": "text/plain" }, body: id });
    const text = await response.text();
    // The script answers 200 with a web page when it fails, so only this exact answer counts.
    if (text.trim() === '{"sent":true}') return true;
    console.error("Email was not sent", response.status, text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 300));
  } catch (error) {
    console.error("Email script could not be reached", error);
  }
  await env.DB.prepare("DELETE FROM outbox WHERE idHash = ?").bind(idHash).run();
  return false;
}

/** Hands out a waiting email once. */
export async function takeMail(db: D1Database, id: string): Promise<unknown> {
  const row = await db.prepare("DELETE FROM outbox WHERE idHash = ? AND expiresAt > ? RETURNING mail").bind(await sha256(id), Date.now()).first<{ mail: string }>();
  return row && JSON.parse(row.mail);
}
