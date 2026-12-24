import { generateNKeysBetween } from "fractional-indexing";
import type { Card } from "../shared/model";
import { buildDocument } from "./doc-content";
import { randomId } from "./ids";

/** Starter content for a demo workspace: a small neighbourhood book fair being planned. */
export function demoContent(userId: string) {
  const plan = randomId();
  const venue = randomId();
  const board = randomId();
  const [todo, doing, done] = [randomId(), randomId(), randomId()];
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  const cards: Pick<Card, "columnId" | "title" | "priority" | "assigneeId" | "dueOn" | "description">[] = [
    { columnId: todo, title: "Print 200 handbills", priority: "low", assigneeId: null, dueOn: inDays(9), description: "" },
    { columnId: todo, title: "Ask the school for 30 chairs", priority: "medium", assigneeId: userId, dueOn: inDays(5), description: "The head teacher is in on weekday mornings." },
    { columnId: todo, title: "Find a storyteller for the children's hour", priority: "none", assigneeId: null, dueOn: null, description: "" },
    { columnId: doing, title: "Confirm stalls with six publishers", priority: "high", assigneeId: userId, dueOn: inDays(2), description: "Four said yes. Two are waiting for the stall size." },
    { columnId: doing, title: "Draw the stall map", priority: "medium", assigneeId: null, dueOn: inDays(4), description: "" },
    { columnId: done, title: "Book the community hall", priority: "urgent", assigneeId: userId, dueOn: null, description: "" },
  ];
  const cardPos = generateNKeysBetween(null, null, cards.length);

  return {
    pages: [
      { id: plan, parentId: null, title: "Book fair plan", pos: "a0" },
      { id: venue, parentId: plan, title: "Venue notes", pos: "a0" },
    ],
    board: { id: board, title: "Book fair tasks", pos: "a0" },
    columns: [
      { id: todo, boardId: board, title: "To do", pos: "a0" },
      { id: doing, boardId: board, title: "In progress", pos: "a1" },
      { id: done, boardId: board, title: "Done", pos: "a2" },
    ],
    cards: cards.map((card, i) => ({ ...card, id: randomId(), boardId: board, pos: cardPos[i]! })),
    documents: {
      [plan]: buildDocument([
        { text: "A one-day neighbourhood book fair in the community hall. Everyone on this page can edit it at the same time." },
        { heading: "What we want" },
        { bullets: ["Six publishers with a stall each", "A children's hour with a storyteller", "A swap table for used books"] },
        { heading: "Before the day" },
        { tasks: [{ text: "Book the community hall", done: true }, { text: "Send the stall map to publishers" }, { text: "Agree on opening hours" }] },
        { heading: "Try this" },
        { text: "Press Invite and send the link to someone, or open it yourself in a private window. You will see their cursor here as they type." },
      ]),
      [venue]: buildDocument([
        { text: "The hall fits about 120 people. The side door is wide enough for tables." },
        { heading: "Ask the caretaker" },
        { tasks: [{ text: "Can we set up the evening before?" }, { text: "How many power sockets work?" }] },
      ]),
    },
  };
}
export type DemoContent = ReturnType<typeof demoContent>;
