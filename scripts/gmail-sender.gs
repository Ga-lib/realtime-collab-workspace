/**
 * Sends Boithok's emails from your own Gmail account. Paste it into a new project on script.google.com
 * and deploy it as a web app that runs as you and that anyone can call.
 *
 * It holds no password. The caller gives only an id, and the script asks Boithok for the email behind it.
 * Boithok hands out each email once, so a stranger who finds the address of this script cannot send anything.
 */
const SITE = "https://boithok.xahangalib19.workers.dev";

function doPost(request) {
  const id = request.postData ? request.postData.contents : "";
  if (!/^\w{40}$/.test(id)) return answer(false);
  const response = UrlFetchApp.fetch(SITE + "/api/outbox/" + id, { muteHttpExceptions: true });
  if (response.getResponseCode() !== 200) return answer(false);
  const mail = JSON.parse(response.getContentText());
  MailApp.sendEmail({ to: mail.to, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: "Boithok" });
  return answer(true);
}

function answer(sent) {
  return ContentService.createTextOutput(JSON.stringify({ sent: sent })).setMimeType(ContentService.MimeType.JSON);
}
