import { create } from "zustand";
import type { Command } from "../../shared/commands";
import type { Member, Presence, ServerMessage } from "../../shared/model";
import { can, type Action, type Role } from "../../shared/roles";
import { newId } from "../api";
import { forget, keep, recall } from "../offline";
import { Socket, type LinkStatus } from "../socket";
import { toast } from "../ui/toast";
import { applyChanges, emptyTables, predict, tablesFrom, type Tables } from "./changes";

interface Pending {
  cmdId: string;
  command: Command;
  settle: (ok: boolean) => void;
}

interface WorkspaceState {
  status: LinkStatus;
  ready: boolean;
  id: string;
  name: string;
  you: string;
  role: Role;
  connId: string;
  presence: Presence[];
  /** What the screen shows: confirmed data with unconfirmed commands applied on top. */
  tables: Tables;
  unsent: number;
}

const initial = (id: string): WorkspaceState => ({
  status: "connecting", ready: false, id, name: "", you: "", role: "viewer", connId: "", presence: [], tables: emptyTables(), unsent: 0,
});

export const useWorkspace = create<WorkspaceState>(() => initial(""));

let socket: Socket | null = null;
let confirmed: Tables = emptyTables();
let pending: Pending[] = [];
let place = "";

function show(extra: Partial<WorkspaceState> = {}) {
  const you = extra.you ?? useWorkspace.getState().you;
  let tables = confirmed;
  for (const { command } of pending) tables = applyChanges(tables, predict(tables, command, you));
  useWorkspace.setState({ ...extra, tables, unsent: pending.length });
  saving ??= setTimeout(save, 300);
}

/** What the browser keeps, so a workspace opens and accepts changes without a connection. */
interface Kept extends Pick<WorkspaceState, "name" | "you" | "role"> {
  tables: Tables;
  pending: Pick<Pending, "cmdId" | "command">[];
}

let saving: ReturnType<typeof setTimeout> | undefined;

function save() {
  clearTimeout(saving);
  saving = undefined;
  const { ready, id, name, you, role } = useWorkspace.getState();
  if (!ready) return;
  const kept: Kept = { name, you, role, tables: confirmed, pending: pending.map(({ cmdId, command }) => ({ cmdId, command })) };
  void keep(`workspace:${id}`, kept);
}
addEventListener("pagehide", () => saving && save());

function settle(cmdId: string, ok: boolean) {
  const found = pending.find((p) => p.cmdId === cmdId);
  pending = pending.filter((p) => p !== found);
  found?.settle(ok);
}

function receive(message: ServerMessage) {
  switch (message.type) {
    case "snapshot": {
      const { data, connId } = message;
      confirmed = tablesFrom(data);
      show({ status: "live", ready: true, name: data.workspace.name, you: data.you, role: data.role, presence: data.presence, connId });
      // Commands are safe to repeat, so anything the server has not confirmed goes out again.
      for (const { cmdId, command } of pending) transmit(cmdId, command);
      socket?.send(JSON.stringify({ type: "at", at: place }));
      return;
    }
    case "changes":
      confirmed = applyChanges(confirmed, message.changes);
      if (message.cmdId) settle(message.cmdId, true);
      show();
      return;
    case "ack":
      settle(message.cmdId, true);
      show();
      return;
    case "refused":
      settle(message.cmdId, false);
      show();
      toast(message.reason);
      return;
    case "presence":
      useWorkspace.setState({ presence: message.list });
      return;
    case "workspace":
      useWorkspace.setState({ name: message.name });
      return;
    case "role":
      useWorkspace.setState({ role: message.role });
      toast(`Your role is now ${message.role}.`);
  }
}

function transmit(cmdId: string, command: Command) {
  socket?.send(JSON.stringify({ type: "cmd", cmdId, command }));
}

export function openWorkspace(id: string): () => void {
  confirmed = emptyTables();
  pending = [];
  useWorkspace.setState(initial(id));
  let opened: Socket | null = null;
  let left = false;
  void recall<Kept>(`workspace:${id}`).then((kept) => {
    if (left) return;
    if (kept) {
      confirmed = kept.tables;
      pending = kept.pending.map((p) => ({ ...p, settle: () => {} }));
      show({ ready: true, name: kept.name, you: kept.you, role: kept.role });
    }
    opened = new Socket(`/workspaces/${id}/live`, {
      message: (data) => receive(JSON.parse(data as string) as ServerMessage),
      status: (status) => {
        useWorkspace.setState({ status });
        if (status === "removed" || status === "deleted") {
          clearTimeout(saving);
          saving = undefined;
          void forget(`workspace:${id}`);
        }
      },
    });
    socket = opened;
  });
  return () => {
    left = true;
    if (saving) save();
    opened?.close();
    if (socket === opened) socket = null;
  };
}

/** Sends a change. It shows at once, waits for a connection if needed, and resolves to whether it was accepted. */
export function send(command: Command): Promise<boolean> {
  const cmdId = newId();
  return new Promise((resolve) => {
    pending = [...pending, { cmdId, command, settle: resolve }];
    transmit(cmdId, command);
    show();
  });
}

/** True for a page made on this device that the server has not confirmed yet. */
export const isUnconfirmed = (pageId: string): boolean => pending.some((p) => p.command.type === "page.create" && p.command.id === pageId);

/** Some things need the server's answer first. Says so and returns true when there is no connection. */
export function needsConnection(): boolean {
  if (useWorkspace.getState().status !== "offline") return false;
  toast("You are offline. You can add a blank page now. This one needs a connection.");
  return true;
}

export function goTo(at: string) {
  place = at;
  socket?.send(JSON.stringify({ type: "at", at }));
}

export const useCan = (action: Action): boolean => useWorkspace((s) => can(s.role, action));

const FORMER: Omit<Member, "id"> = { name: "Former member", color: -1, role: "viewer", isGuest: false, joinedAt: 0 };
export const useMember = (id: string): Member => {
  const member = useWorkspace((s) => s.tables.member[id]);
  return member ?? { ...FORMER, id };
};
export const memberNow = (id: string): Member => useWorkspace.getState().tables.member[id] ?? { ...FORMER, id };
