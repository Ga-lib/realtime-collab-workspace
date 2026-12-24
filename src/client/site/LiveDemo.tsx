import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import * as awareness from "y-protocols/awareness";
import * as Y from "yjs";
import type { Person } from "../../shared/model";
import { editorExtensions } from "../docs/extensions";
import { Avatar } from "../ui/people";

const PEOPLE: [Person, Person] = [{ id: "rafi", name: "Rafi", color: 3 }, { id: "nusrat", name: "Nusrat", color: 0 }];
const personFor = (id: string) => PEOPLE.find((p) => p.id === id) ?? PEOPLE[0];
const TRAVEL_MS = 90;

const START = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Friday dinner" }] },
    { type: "paragraph", content: [{ type: "text", text: "Eight people, my place, from seven." }] },
    {
      type: "taskList",
      content: ["Rice and beef tehari", "Borhani", "Something sweet"].map((text, i) => ({
        type: "taskItem", attrs: { checked: i === 0 }, content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      })),
    },
    { type: "paragraph" },
  ],
};
const LINE = "I can bring mishti doi from Bogura.";

/** Two copies of one document joined by a small imitation of a network. The merging is the real thing. */
class Pair {
  readonly docs: [Y.Doc, Y.Doc] = [new Y.Doc(), new Y.Doc()];
  readonly cursors = this.docs.map((d) => new awareness.Awareness(d)) as [awareness.Awareness, awareness.Awareness];
  connected = true;

  constructor() {
    [0, 1].forEach((from) => {
      const to = 1 - from;
      const here = this.cursors[from]!;
      const there = this.cursors[to]!;
      this.docs[from]!.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin === this || !this.connected) return;
        setTimeout(() => Y.applyUpdate(this.docs[to]!, update, this), TRAVEL_MS);
      });
      here.on("update", (_: unknown, origin: unknown) => {
        if (origin === this || !this.connected) return;
        const update = awareness.encodeAwarenessUpdate(here, [here.clientID]);
        setTimeout(() => this.connected && awareness.applyAwarenessUpdate(there, update, this), TRAVEL_MS);
      });
    });
  }

  setConnected(on: boolean) {
    this.connected = on;
    const [a, b] = this.docs;
    const [ca, cb] = this.cursors;
    if (!on) {
      awareness.removeAwarenessStates(ca, [cb.clientID], this);
      awareness.removeAwarenessStates(cb, [ca.clientID], this);
      return;
    }
    const [forB, forA] = [Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)), Y.encodeStateAsUpdate(b, Y.encodeStateVector(a))];
    Y.applyUpdate(b, forB, this);
    Y.applyUpdate(a, forA, this);
    for (const c of this.cursors) c.setLocalState(c.getLocalState());
  }

  destroy() {
    this.cursors.forEach((c) => c.destroy());
    this.docs.forEach((d) => d.destroy());
  }
}

export default function LiveDemo() {
  const [pair, setPair] = useState<Pair | null>(null);
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    const made = new Pair();
    setPair(made);
    return () => made.destroy();
  }, []);
  const toggle = () => {
    pair?.setConnected(!connected);
    setConnected(!connected);
  };
  return (
    <section className="live-demo" aria-labelledby="demo-title">
      <div className="live-demo-bar">
        <h2 id="demo-title">{connected ? "One document, two people. Type in either window." : "Nusrat is offline. Type in both windows, then reconnect her."}</h2>
        <button type="button" className="button quiet-button" onClick={toggle}>{connected ? "Disconnect Nusrat" : "Reconnect Nusrat"}</button>
      </div>
      <div className="windows">
        {PEOPLE.map((person, i) => (
          <div key={person.id} className="window" data-offline={(!connected && i === 1) || undefined}>
            <p className="window-bar"><Avatar person={person} size={22} label={false} /> {person.name}{!connected && i === 1 && " is offline"}</p>
            {pair && <Pane pair={pair} side={i as 0 | 1} person={person} />}
          </div>
        ))}
      </div>
    </section>
  );
}

function Pane({ pair, side, person }: { pair: Pair; side: 0 | 1; person: Person }) {
  const editor = useEditor({
    extensions: editorExtensions({ doc: pair.docs[side], awareness: pair.cursors[side], you: person, personFor, placeholder: "" }),
    editorProps: { attributes: { class: "prose", "aria-label": `${person.name}'s copy of the document` } },
    onCreate: ({ editor: e }) => {
      if (side === 0) e.commands.setContent(START);
    },
  }, [pair]);
  useEffect(() => (side === 1 && editor ? typeOnce(editor) : undefined), [editor]);
  return <EditorContent editor={editor} />;
}

/** Nusrat adds one line after the page opens. It stops as soon as the visitor does anything. */
function typeOnce(editor: Editor): () => void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  let at = 0;
  let timer = setTimeout(step, 1400);
  function stop() {
    clearTimeout(timer);
    removeEventListener("pointerdown", stop);
    removeEventListener("keydown", stop);
  }
  function step() {
    if (editor.isDestroyed) return;
    if (at === 0) editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent({ type: "text", text: LINE[at]! });
    at++;
    if (at < LINE.length) timer = setTimeout(step, 45 + Math.random() * 70);
    else stop();
  }
  addEventListener("pointerdown", stop);
  addEventListener("keydown", stop);
  return stop;
}
