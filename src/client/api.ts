import type { Invite, Me, PageVersion, WorkspaceSummary } from "../shared/model";
import type { Role } from "../shared/roles";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "No connection. Check your internet and try again.");
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !data) throw new ApiError(response.status, data?.error ?? "Something went wrong. Try again.");
  return data;
}

interface Credentials {
  email: string;
  password: string;
}

export const api = {
  me: () => call<{ me: Me; workspaces: WorkspaceSummary[] }>("GET", "/me"),
  rename: (name: string) => call("PATCH", "/me", { name }),
  upgrade: (input: Credentials & { name: string }) => call("POST", "/me/upgrade", input),
  signup: (input: Credentials & { name: string }) => call<{ workspaceId: string }>("POST", "/auth/signup", input),
  login: (input: Credentials) => call("POST", "/auth/login", input),
  changePassword: (current: string, password: string) => call("POST", "/me/password", { current, password }),
  signOutOthers: () => call("POST", "/me/sign-out-others"),
  deleteAccount: (current: string) => call("POST", "/me/delete", { current }),
  versions: (id: string, pageId: string) => call<{ versions: PageVersion[] }>("GET", `/workspaces/${id}/pages/${pageId}/versions`),
  saveVersion: (id: string, pageId: string) => call("POST", `/workspaces/${id}/pages/${pageId}/versions`),
  version: async (id: string, pageId: string, version: number): Promise<Uint8Array> => {
    const response = await fetch(`/api/workspaces/${id}/pages/${pageId}/versions/${version}`);
    if (!response.ok) throw new ApiError(response.status, "That version could not be loaded. Try again.");
    return new Uint8Array(await response.arrayBuffer());
  },
  logout: () => call("POST", "/auth/logout"),
  demo: () => call<{ workspaceId: string }>("POST", "/auth/demo"),
  config: () => call<{ email: boolean }>("GET", "/config"),
  forgot: (email: string) => call("POST", "/auth/forgot", { email }),
  reset: (token: string, password: string) => call("POST", "/auth/reset", { token, password }),
  invite: (token: string) => call<{ workspace: string; role: Role }>("GET", `/invites/${token}`),
  acceptInvite: (token: string, name?: string) => call<{ workspaceId: string }>("POST", `/invites/${token}/accept`, { name }),
  createWorkspace: (name: string) => call<{ workspaceId: string }>("POST", "/workspaces", { name }),
  renameWorkspace: (id: string, name: string) => call("PATCH", `/workspaces/${id}`, { name }),
  deleteWorkspace: (id: string) => call("DELETE", `/workspaces/${id}`),
  invites: (id: string) => call<{ invites: Invite[] }>("GET", `/workspaces/${id}/invites`),
  createInvite: (id: string, role: Role, email?: string) => call<{ invite: Invite }>("POST", `/workspaces/${id}/invites`, { role, email }),
  deleteInvite: (id: string, token: string) => call("DELETE", `/workspaces/${id}/invites/${token}`),
  setRole: (id: string, userId: string, role: Role) => call("PATCH", `/workspaces/${id}/members/${userId}`, { role }),
  removeMember: (id: string, userId: string) => call("DELETE", `/workspaces/${id}/members/${userId}`),
};

export function newId(): string {
  const letters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuv";
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => letters[b % 58]).join("");
}
