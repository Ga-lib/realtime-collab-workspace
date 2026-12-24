# How Boithok works

## The pieces

| Piece | Holds | Why |
| --- | --- | --- |
| D1 database | Accounts, sessions, workspaces, members, invites | These are looked up across workspaces |
| `WorkspaceRoom`, one per workspace | Pages, boards, cards, comments, notifications, who is online | One object handles every change in order, so there are no races to resolve |
| `DocumentRoom`, one per page | The text of one document, as Yjs updates | A busy document does not slow down the rest of the workspace |
| `AccountGuard`, one per email address | Password hashing and failed sign-in counts | The free Worker CPU limit of 10 ms is too short for a safe hash. An object has 30 seconds |

All three room types are Durable Objects with their own SQLite storage. Their WebSockets hibernate, so an open but idle tab uses no compute time.

## Two kinds of live data

**Document text uses a CRDT (Yjs).** Two people can type in the same sentence, online or offline, and both edits survive. The server stores and relays updates, and drops updates from people who may not edit.

**Everything else uses ordered commands.** A card has one column and one assignee, so merging makes no sense there. The client sends a command such as `card.update`, the workspace object checks it, saves it and sends the result to everyone.

The client shows its own change at once:

1. It keeps the confirmed state and a list of commands the server has not answered yet.
2. The screen shows the confirmed state with those commands applied on top.
3. When an answer arrives, the command leaves the list. A refusal needs no undo logic, because the guess simply disappears.
4. After a lost connection, the client loads a fresh snapshot and sends the open commands again. IDs come from the client, so sending twice does no harm.

## Order of cards and pages

Positions are strings made by fractional indexing. Moving a card writes one row and never renumbers the others. If two people pick the same position at the same moment, the ID breaks the tie, so everyone still sees the same order.

## Comments on text

A comment stores Yjs relative positions, not character offsets, so it stays on its words while others edit around it. The highlight is drawn from the comment and is not part of the document. That is why people who may comment but not edit can still mark text.

## Permissions

`src/shared/roles.ts` has the only permission check. The client uses it to hide controls and the server uses it to decide. Membership is read from the database on every request and every new connection. When a role changes, the workspace object updates the sockets that are already open, including those on documents, and closes them if the person was removed.

A cursor message is relayed only if it carries the user ID of its own connection, and names come from the member list. Nobody can write under another name.

## Known limits

- One document can grow to about 8 MB of edit history, and a workspace to 300 pages and 5,000 cards.
- Offline work needs the tab to stay open. A reload without a connection does not open the app.
- There is no email, so there are no email invites and no password reset.
- Invite tokens are stored as they are, so that owners can copy a link again. Owners can turn a link off at any time.
