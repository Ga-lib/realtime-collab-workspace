import type { Role } from "./roles";

export interface Person {
  id: string;
  name: string;
  /** Index into the people colours. Colour is how the interface tells people apart. */
  color: number;
}

export interface Me extends Person {
  email: string | null;
  isGuest: boolean;
}

export interface Member extends Person {
  role: Role;
  isGuest: boolean;
  joinedAt: number;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  role: Role;
}

export interface Invite {
  token: string;
  /** Set when the invite was sent by email. Such an invite works once. */
  email: string | null;
  role: Role;
  createdAt: number;
  expiresAt: number;
}

export interface Page {
  id: string;
  parentId: string | null;
  title: string;
  pos: string;
  /** Plain text of the document, kept for search. */
  text: string;
  createdBy: string;
  updatedBy: string;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Board {
  id: string;
  title: string;
  pos: string;
}

export interface Column {
  id: string;
  boardId: string;
  title: string;
  pos: string;
}

export const LABELS = ["none", "low", "medium", "high", "urgent"] as const;
export type Priority = (typeof LABELS)[number];

export interface Card {
  id: string;
  boardId: string;
  columnId: string;
  title: string;
  description: string;
  pos: string;
  assigneeId: string | null;
  dueOn: string | null;
  priority: Priority;
  createdBy: string;
  updatedAt: number;
}

export interface Anchor {
  /** Yjs relative positions, base64. They stay attached to the text while others edit. */
  from: string;
  to: string;
}

export interface Comment {
  id: string;
  targetType: "page" | "card";
  targetId: string;
  threadId: string | null;
  body: string;
  mentions: string[];
  anchor: Anchor | null;
  quote: string | null;
  authorId: string;
  createdAt: number;
  editedAt: number | null;
  resolvedAt: number | null;
}

export interface Notification {
  id: string;
  userId: string;
  kind: "mention" | "reply" | "assigned";
  actorId: string;
  targetType: "page" | "card";
  targetId: string;
  preview: string;
  createdAt: number;
  readAt: number | null;
}

export interface Entities {
  page: Page;
  board: Board;
  column: Column;
  card: Card;
  comment: Comment;
  notification: Notification;
  member: Member;
}
export type EntityName = keyof Entities;

export type Change = {
  [K in EntityName]: { kind: K; row: Entities[K] } | { kind: K; gone: string };
}[EntityName];

export interface PageVersion {
  id: number;
  createdAt: number;
  /** Who edited the page since the version before this one. */
  authors: string[];
}

export interface Presence {
  /** One per open tab. */
  connId: string;
  userId: string;
  /** Path inside the workspace, such as "p/abc" or "b/xyz". */
  at: string;
}

export interface Snapshot {
  workspace: { id: string; name: string };
  you: string;
  role: Role;
  pages: Page[];
  boards: Board[];
  columns: Column[];
  cards: Card[];
  comments: Comment[];
  notifications: Notification[];
  members: Member[];
  presence: Presence[];
}

export type ServerMessage =
  | { type: "snapshot"; connId: string; data: Snapshot }
  | { type: "changes"; cmdId?: string; changes: Change[] }
  | { type: "ack"; cmdId: string }
  | { type: "refused"; cmdId: string; reason: string }
  | { type: "presence"; list: Presence[] }
  | { type: "workspace"; name: string }
  | { type: "role"; role: Role };

/** WebSocket close codes the client treats as final. */
export const CLOSE_REMOVED = 4403;
export const CLOSE_DELETED = 4410;
export const CLOSE_TOO_LARGE = 4413;

export const PEOPLE_COLORS = 8;
