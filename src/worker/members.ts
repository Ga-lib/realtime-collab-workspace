import type { Member } from "../shared/model";

type MemberRow = Omit<Member, "isGuest"> & { isGuest: number };

const SELECT = `SELECT u.id, u.name, u.color, u.isGuest, m.role, m.joinedAt
  FROM members m JOIN users u ON u.id = m.userId WHERE m.workspaceId = ?1`;

const toMember = (row: MemberRow): Member => ({ ...row, isGuest: row.isGuest === 1 });

export async function listMembers(db: D1Database, workspaceId: string): Promise<Member[]> {
  const { results } = await db.prepare(`${SELECT} ORDER BY m.joinedAt`).bind(workspaceId).all<MemberRow>();
  return results.map(toMember);
}

export async function findMember(db: D1Database, workspaceId: string, userId: string): Promise<Member | null> {
  const row = await db.prepare(`${SELECT} AND u.id = ?2`).bind(workspaceId, userId).first<MemberRow>();
  return row && toMember(row);
}
