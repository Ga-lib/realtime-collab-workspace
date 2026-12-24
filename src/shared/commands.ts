import * as v from "valibot";
import type { Action } from "./roles";
import { LABELS } from "./model";
import { TEMPLATES } from "./templates";

const id = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{6,40}$/));
const pos = v.pipe(v.string(), v.regex(/^[0-9A-Za-z]{1,200}$/));
const title = v.pipe(v.string(), v.maxLength(200));
const named = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80));
const day = v.pipe(v.string(), v.isoDate());
const body = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(4000));
const target = v.picklist(["page", "card"]);
const relative = v.pipe(v.string(), v.maxLength(400));

const cardPatch = v.partial(
  v.strictObject({
    columnId: id,
    title,
    description: v.pipe(v.string(), v.maxLength(10_000)),
    pos,
    assigneeId: v.nullable(id),
    dueOn: v.nullable(day),
    priority: v.picklist(LABELS),
  }),
);

export const Command = v.variant("type", [
  v.object({ type: v.literal("page.create"), id, parentId: v.nullable(id), title, pos, template: v.optional(v.picklist(TEMPLATES)) }),
  v.object({
    type: v.literal("page.update"),
    id,
    patch: v.partial(v.strictObject({ title, parentId: v.nullable(id), pos })),
  }),
  v.object({ type: v.literal("page.delete"), id }),
  v.object({ type: v.literal("page.restore"), id }),
  v.object({ type: v.literal("page.purge"), id }),
  v.object({ type: v.literal("board.create"), id, title: named, pos }),
  v.object({
    type: v.literal("board.update"),
    id,
    patch: v.partial(v.strictObject({ title: named, pos })),
  }),
  v.object({ type: v.literal("board.delete"), id }),
  v.object({ type: v.literal("column.create"), id, boardId: id, title: named, pos }),
  v.object({
    type: v.literal("column.update"),
    id,
    patch: v.partial(v.strictObject({ title: named, pos })),
  }),
  v.object({ type: v.literal("column.delete"), id }),
  v.object({ type: v.literal("card.create"), id, boardId: id, columnId: id, title: named, pos }),
  v.object({ type: v.literal("card.update"), id, patch: cardPatch }),
  v.object({ type: v.literal("card.delete"), id }),
  v.object({ type: v.literal("card.restore"), id }),
  v.object({
    type: v.literal("comment.create"),
    id,
    targetType: target,
    targetId: id,
    threadId: v.nullable(id),
    body,
    mentions: v.pipe(v.array(id), v.maxLength(20)),
    anchor: v.nullable(v.strictObject({ from: relative, to: relative })),
    quote: v.nullable(v.pipe(v.string(), v.maxLength(300))),
  }),
  v.object({ type: v.literal("comment.update"), id, body }),
  v.object({ type: v.literal("comment.resolve"), id, resolved: v.boolean() }),
  v.object({ type: v.literal("comment.delete"), id }),
  v.object({ type: v.literal("notification.read"), id: v.nullable(id) }),
]);
export type Command = v.InferOutput<typeof Command>;

export const ClientMessage = v.variant("type", [
  v.object({ type: v.literal("cmd"), cmdId: id, command: Command }),
  v.object({ type: v.literal("at"), at: v.pipe(v.string(), v.maxLength(60)) }),
]);
export type ClientMessage = v.InferOutput<typeof ClientMessage>;

export function actionFor(command: Command): Action {
  if (command.type.startsWith("comment.")) return "comment";
  if (command.type === "notification.read") return "read";
  return "edit";
}
