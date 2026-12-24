import { create } from "zustand";
import type { Command } from "../../shared/commands";
import type { Member, Presence, ServerMessage } from "../../shared/model";
import { can, type Action, type Role } from "../../shared/roles";
import { newId } from "../api";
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
}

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
  const opened = new Socket(`/workspaces/${id}/live`, {
    message: (data) => receive(JSON.parse(data as string) as ServerMessage),
    status: (status) => useWorkspace.setState({ status }),
  });
  socket = opened;
  return () => {
    opened.close();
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
