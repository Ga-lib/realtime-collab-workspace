import type { Role } from "../shared/roles";

/** What the Worker tells a Durable Object about an already authenticated socket. */
export interface LiveUser {
  userId: string;
  role: Role;
  workspaceId: string;
  pageId?: string;
}

const HEADER = "x-live-user";

export function withLiveUser(request: Request, user: LiveUser): Request {
  const headers = new Headers(request.headers);
  headers.set(HEADER, JSON.stringify(user));
  return new Request(request, { headers });
}

export function readLiveUser(request: Request): LiveUser {
  return JSON.parse(request.headers.get(HEADER)!) as LiveUser;
}
