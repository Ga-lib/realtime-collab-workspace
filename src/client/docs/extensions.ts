import type { Extensions } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import type { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";
import type { Person } from "../../shared/model";
import { DOC_FIELD } from "../../shared/protocol";
import { personColor } from "../ui/people";

/** The document format. The history view and the Markdown export use exactly the same one. */
export const documentExtensions: Extensions = [
  StarterKit.configure({
    undoRedo: false,
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, defaultProtocol: "https", HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" } },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
];

interface Options {
  doc: Y.Doc;
  awareness: Awareness;
  you: Person;
  /** Cursors carry only a user ID. The name and colour come from the member list. */
  personFor: (id: string) => Person;
  placeholder: string;
}

export function editorExtensions({ doc, awareness, you, personFor, placeholder }: Options): Extensions {
  return [
    ...documentExtensions,
    Placeholder.configure({ placeholder }),
    Collaboration.configure({ document: doc, field: DOC_FIELD }),
    CollaborationCaret.configure({
      provider: { awareness },
      // The library wants a hex colour here. The real colour is set in `render`.
      user: { id: you.id, name: you.name, color: "#17233b" },
      render: (user) => {
        const person = personFor(String(user.id));
        const caret = document.createElement("span");
        caret.className = "caret";
        caret.style.setProperty("--person", personColor(person.color));
        const label = document.createElement("span");
        label.className = "caret-label";
        label.textContent = person.name;
        caret.append("\u2060", label, "\u2060");
        return caret;
      },
      selectionRender: (user) => ({
        class: "caret-selection",
        style: `--person: ${personColor(personFor(String(user.id)).color)}`,
      }),
    }),
  ];
}
