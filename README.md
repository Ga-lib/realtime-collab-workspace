# Boithok

[![Checks](https://github.com/Ga-lib/realtime-collab-workspace/actions/workflows/checks.yml/badge.svg)](https://github.com/Ga-lib/realtime-collab-workspace/actions/workflows/checks.yml)

A real-time workspace for documents and task boards, like a small Notion and Trello in one. Everyone sees each change as it happens, and edits made offline merge when you reconnect.

**Live:** <https://boithok.xahangalib19.workers.dev> (press **Try the demo**, no sign-up needed)

![A page being edited by three people, with a live cursor and a comment](docs/document.png)

*Boithok* (বৈঠক) is the Bangla word for people sitting down together to talk something through.

## What it does

- **Live documents.** Several people type in one page and see each other's cursors. Headings, checklists, quotes, code and links, with a `/` menu.
- **Live boards.** Drag cards with a mouse, a finger or the keyboard. Assign people, due dates and priorities.
- **Comments and notifications.** Comment on selected text or on a card, reply, resolve and mention people with `@`. A comment stays on its words while the text around it changes.
- **Version history and undo.** A page keeps a version for every 10 minutes of editing, up to 50. A deleted card comes back with one click, a deleted page waits in the bin.
- **Templates and export.** Start from a project plan, meeting notes or a week plan. Copy or download any page as Markdown.
- **Roles.** Owner, editor, commenter and viewer. The server enforces them, and a changed role applies at once to pages that are already open.
- **Your account.** Change the password, log out other devices or delete the account with everything only you use. With Gmail connected, people can also reset a forgotten password and be invited by email.
- **Presence.** See who is online, which page they are on and which card they have open.
- **Works without a connection.** Open a workspace, write pages and move cards offline. Everything is sent when you reconnect, even if you closed the browser in between.

![A board with three columns](docs/board.png)

## How it works

```mermaid
flowchart LR
  A[Browser: React, Tiptap, Yjs] -->|HTTPS| W[Cloudflare Worker, Hono]
  A <-->|WebSocket| W
  W --> D[(D1: accounts, members, invites)]
  W <--> R[WorkspaceRoom: one per workspace]
  W <--> P[DocumentRoom: one per page]
  P -->|text for search| R
```

Document text is a CRDT, so simultaneous edits always merge. Boards, comments and pages go through one Durable Object per workspace, which puts every change in order and sends it to everyone. [docs/architecture.md](docs/architecture.md) explains the design and its limits.

| Folder | Contents |
| --- | --- |
| `src/worker` | API routes and the Durable Objects |
| `src/client` | The interface |
| `src/shared` | Data types, validated commands and the permission check, used by both sides |
| `migrations` | D1 schema |
| `tests` | Integration tests that run inside the Workers runtime |
| `e2e` | Tests with two separate browsers in one workspace |

## Run it

You need Node.js 22 or newer. No account and no keys are needed.

```sh
npm install
npm start          # http://localhost:8787
```

`npm run dev` starts the same app with live reload on port 5173.

```sh
npm test           # 40 integration tests
npm run test:e2e   # 19 browser tests, with two people and accessibility checks (run "npx playwright install chromium" once)
npm run typecheck
```

## Deploy it

It runs on the Cloudflare Workers free plan, with no payment method.

1. `npx wrangler login`
2. `npx wrangler d1 create boithok`, then put the printed ID in `wrangler.jsonc`.
3. `npm run deploy`

To switch on password reset and email invites, let a small Google script send them from your Gmail. It is free, up to 100 emails a day, and needs no domain and no API key.

1. Put your site address in [`scripts/gmail-sender.gs`](scripts/gmail-sender.gs) and paste the file into a new project on [script.google.com](https://script.google.com).
2. Choose Deploy, New deployment, Web app. Execute as **Me**, access for **Anyone**.
3. Give the app the address that ends in `/exec`: `npx wrangler secret put MAIL_SCRIPT_URL`

The **Deploy** workflow does the same from GitHub if you add the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets.

On the free plan, requests fail when a daily limit is reached and work again the next day. Nothing is charged. Demo workspaces are deleted after 7 days.

## License

[MIT](LICENSE)
