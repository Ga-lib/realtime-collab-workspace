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

## Without a connection

A service worker keeps the app's own files. It never stores API answers. The confirmed state of each workspace, the commands still waiting for an answer and the text of opened pages are kept in IndexedDB. On the next visit the workspace opens from there, connects, loads a fresh snapshot and sends the waiting commands. The local text of a page is one more Yjs copy, so it merges like any other.

Logging out deletes all of it, and so does being logged out from another device.

## Order of cards and pages

Positions are strings made by fractional indexing. Moving a card writes one row and never renumbers the others. If two people pick the same position at the same moment, the ID breaks the tie, so everyone still sees the same order.

## Comments on text

A comment stores Yjs relative positions, not character offsets, so it stays on its words while others edit around it. The highlight is drawn from the comment and is not part of the document. That is why people who may comment but not edit can still mark text.

## Getting things back

Before an edit, a document checks the age of its newest version. If that is more than ten minutes, it keeps the text as it is at that moment, so there is always a copy from before someone cleared the page. Restoring is an ordinary edit: it merges with what others are typing, and the replaced text is kept as a version first.

Deleted cards stay in storage for seven days, hidden from every client, so Undo also brings back their comments. Deleting a column or a board is final and asks first.

## Permissions

`src/shared/roles.ts` has the only permission check. The client uses it to hide controls and the server uses it to decide. Membership is read from the database on every request and every new connection. When a role changes, the workspace object updates the sockets that are already open, including those on documents, and closes them if the person was removed.

A cursor message is relayed only if it carries the user ID of its own connection, and names come from the member list. Nobody can write under another name.

## Protection against misuse

- Sign-in, sign-up and demo requests are limited per address. Ten wrong passwords lock an account for ten minutes.
- A reset link works once and for one hour. Only a hash of it is stored, and the token follows the # in the link, so it stays out of server logs. The answer is the same whether or not the address has an account.
- Emails go out through a Google script that runs in the owner's Gmail account. The app gives the script only a random id. The script then collects the email from the app, which hands it out once and within a minute. So the script holds no password, and a stranger who finds its address cannot send anything with it.
- Email has daily limits per person and in total, and invites stop first so that resets still go out. Names lose dots and slashes in emails, so nobody can use an invite to send a link to strangers. Guests cannot send email.
- A connection that sends more than 150 messages in ten seconds is closed, because every message is sent on to everyone else.
- A page that grows past its limit closes with its own code. The client then stops and tells the writer, instead of sending the same text again and again.
- Changing the password or deleting the account asks for the current password, and a new password ends every other session.

## Known limits

- One document can grow to about 8 MB of edit history. Versions are kept while it is below 1.5 MB.
- A workspace holds up to 300 pages and 5,000 cards.
- Offline, only pages that were opened before on the device have their text. Making a board or using a template needs a connection.
- Without the Gmail script there are no email invites and no password reset. The app hides both.
- Invite tokens are stored as they are, so that owners can copy a link again. Owners can turn a link off at any time.
