export const ROLES = ["owner", "editor", "commenter", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export type Action = "read" | "comment" | "edit" | "manage";

const RANK: Record<Role, number> = { viewer: 0, commenter: 1, editor: 2, owner: 3 };
const NEEDS: Record<Action, number> = { read: 0, comment: 1, edit: 2, manage: 3 };

/** The one permission check. The server enforces it and the client uses it to hide controls. */
export function can(role: Role | undefined, action: Action): boolean {
  return role !== undefined && RANK[role] >= NEEDS[action];
}
