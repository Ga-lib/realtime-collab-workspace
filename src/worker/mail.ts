/** Set as secrets. Without them the app runs as before and hides everything that needs email. */
interface MailSettings {
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
}

interface Mail {
  to: string;
  subject: string;
  /** Paragraphs of plain text. */
  lines: string[];
  button: { label: string; url: string };
}

/** The free plan allows 300 a day. Invites stop earlier, so password resets always have room. */
export const DAILY = { all: 280, invites: 180, invitesPerPerson: 15, resetsPerPerson: 5 };

const settings = (env: Env) => env as Env & MailSettings;

export const canSendMail = (env: Env): boolean => Boolean(settings(env).BREVO_API_KEY && settings(env).EMAIL_FROM);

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

export async function sendMail(env: Env, mail: Mail): Promise<boolean> {
  const { BREVO_API_KEY, EMAIL_FROM } = settings(env);
  const { lines, button } = mail;
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "Boithok", email: EMAIL_FROM },
      to: [{ email: mail.to }],
      subject: mail.subject,
      textContent: `${lines.join("\n\n")}\n\n${button.label}: ${button.url}\n`,
      htmlContent: `<!doctype html><html><body style="margin:0;padding:32px 20px;font:16px/1.5 system-ui,sans-serif;color:#17233b">
<div style="max-width:460px;margin:0 auto"><p style="font-size:20px;font-weight:700;margin:0 0 20px">Boithok</p>
${lines.map((l) => `<p style="margin:0 0 16px">${escape(l)}</p>`).join("\n")}
<p style="margin:24px 0"><a href="${escape(button.url)}" style="display:inline-block;padding:12px 22px;background:#17233b;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600">${escape(button.label)}</a></p>
</div></body></html>`,
    }),
  });
  if (!response.ok) console.error("Email was not accepted", response.status, (await response.text()).slice(0, 300));
  return response.ok;
}
