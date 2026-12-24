import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import { fromBase64, toBase64 } from "lib0/buffer";
import * as Y from "yjs";
import type { Anchor } from "../../shared/model";

export interface AnchoredThread {
  id: string;
  anchor: Anchor;
}

interface AnchorState {
  threads: AnchoredThread[];
  active: string | null;
  decorations: DecorationSet;
}

const key = new PluginKey<AnchorState>("comment-anchors");

function binding(state: EditorState) {
  const sync = ySyncPluginKey.getState(state);
  return sync?.binding ? { doc: sync.doc as Y.Doc, type: sync.type as Y.XmlFragment, mapping: sync.binding.mapping } : null;
}

const encode = (position: Y.RelativePosition) => toBase64(Y.encodeRelativePosition(position));
const decode = (text: string) => Y.decodeRelativePosition(fromBase64(text));

/**
 * Points at the first selected letter. At the start of a paragraph the usual position means the paragraph itself,
 * and words typed in front later would become part of the comment.
 */
function startOfText(from: number, y: NonNullable<ReturnType<typeof binding>>): Y.RelativePosition | null {
  const next = Y.createAbsolutePositionFromRelativePosition(absolutePositionToRelativePosition(from + 1, y.type, y.mapping), y.doc);
  return next?.type instanceof Y.XmlText && next.index > 0 ? Y.createRelativePositionFromTypeIndex(next.type, next.index - 1) : null;
}

export function anchorForSelection(editor: Editor): Anchor | null {
  const y = binding(editor.state);
  const { from, to, empty } = editor.state.selection;
  if (!y || empty) return null;
  return {
    from: encode(startOfText(from, y) ?? absolutePositionToRelativePosition(from, y.type, y.mapping)),
    to: encode(absolutePositionToRelativePosition(to, y.type, y.mapping)),
  };
}

function rangeOf(y: ReturnType<typeof binding>, size: number, anchor: Anchor): { from: number; to: number } | null {
  if (!y) return null;
  try {
    const from = relativePositionToAbsolutePosition(y.doc, y.type, decode(anchor.from), y.mapping);
    const to = relativePositionToAbsolutePosition(y.doc, y.type, decode(anchor.to), y.mapping);
    if (from === null || to === null || from >= to || to > size) return null;
    return { from, to };
  } catch {
    return null;
  }
}

function decorate(before: EditorState, doc: Node, threads: AnchoredThread[], active: string | null): DecorationSet {
  const y = binding(before);
  const marks = threads.flatMap(({ id, anchor }) => {
    const range = rangeOf(y, doc.content.size, anchor);
    if (!range) return [];
    return [Decoration.inline(range.from, range.to, { class: id === active ? "noted noted-active" : "noted", "data-thread": id })];
  });
  return DecorationSet.create(doc, marks);
}

export function showThreads(editor: Editor, threads: AnchoredThread[], active: string | null) {
  editor.view.dispatch(editor.state.tr.setMeta(key, { threads, active }).setMeta("addToHistory", false));
}

export function scrollToThread(editor: Editor, anchor: Anchor) {
  const range = rangeOf(binding(editor.state), editor.state.doc.content.size, anchor);
  if (!range) return;
  const { node } = editor.view.domAtPos(range.from);
  (node instanceof Element ? node : node.parentElement)?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** Highlights commented text. The highlight is drawn from the comments, so it never changes the document. */
export const CommentAnchors = Extension.create<{ onOpen: (id: string) => void }>({
  name: "commentAnchors",
  addOptions: () => ({ onOpen: () => {} }),
  addProseMirrorPlugins() {
    const { onOpen } = this.options;
    return [
      new Plugin<AnchorState>({
        key,
        state: {
          init: () => ({ threads: [], active: null, decorations: DecorationSet.empty }),
          apply(tr, value, before) {
            const set = tr.getMeta(key) as Pick<AnchorState, "threads" | "active"> | undefined;
            if (!set && !tr.docChanged) return value;
            const { threads, active } = set ?? value;
            // Moving the old marks is enough while this person types, and much cheaper than resolving every anchor.
            // An edit from someone else replaces whole nodes, which would drop the marks inside them.
            // The sync plugin runs after this one, so its binding has to come from the state before the edit.
            const fromOthers = Boolean((tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin);
            const decorations = set || fromOthers ? decorate(before, tr.doc, threads, active) : value.decorations.map(tr.mapping, tr.doc);
            return { threads, active, decorations };
          },
        },
        props: {
          decorations: (state) => key.getState(state)?.decorations,
          handleClick(_view, _pos, event) {
            const id = (event.target as Element).closest?.("[data-thread]")?.getAttribute("data-thread");
            if (id) onOpen(id);
            return false;
          },
        },
      }),
    ];
  },
});
