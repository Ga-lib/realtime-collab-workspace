import * as Y from "yjs";
import { DOC_FIELD } from "../shared/protocol";

const MAX_TEXT = 5000;

/** Plain text of a document, one line per block. */
export function plainText(root: Y.XmlFragment): string {
  let out = "";
  const walk = (node: unknown) => {
    if (out.length >= MAX_TEXT) return;
    if (node instanceof Y.XmlText) {
      for (const part of node.toDelta() as { insert: unknown }[]) {
        if (typeof part.insert === "string") out += part.insert;
      }
      out += "\n";
    } else if (node instanceof Y.XmlFragment) {
      node.toArray().forEach(walk);
    }
  };
  walk(root);
  return out.slice(0, MAX_TEXT).trim();
}

type Block =
  | { heading: string; level?: number }
  | { text: string }
  | { bullets: string[] }
  | { tasks: { text: string; done?: boolean }[] };

function element(name: string, attrs: Record<string, unknown>, children: (Y.XmlElement | Y.XmlText)[]) {
  const el = new Y.XmlElement(name);
  // The editor stores numbers and booleans as they are, although the Yjs type says string.
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value as string);
  el.insert(0, children);
  return el;
}

const paragraph = (text: string) => element("paragraph", {}, [new Y.XmlText(text)]);

/** Builds a starter document in the same shape the editor uses. */
export function buildDocument(blocks: Block[]): Uint8Array {
  const doc = new Y.Doc();
  const nodes = blocks.map((block) => {
    if ("heading" in block) return element("heading", { level: block.level ?? 2 }, [new Y.XmlText(block.heading)]);
    if ("bullets" in block) {
      return element("bulletList", {}, block.bullets.map((b) => element("listItem", {}, [paragraph(b)])));
    }
    if ("tasks" in block) {
      return element(
        "taskList",
        {},
        block.tasks.map((t) => element("taskItem", { checked: t.done ?? false }, [paragraph(t.text)])),
      );
    }
    return paragraph(block.text);
  });
  doc.getXmlFragment(DOC_FIELD).insert(0, nodes);
  return Y.encodeStateAsUpdate(doc);
}
