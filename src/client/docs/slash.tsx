import { Extension, type Editor, type Range } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import { Code, Heading1, Heading2, Heading3, List, ListChecks, ListOrdered, Minus, Pilcrow, Quote, type LucideIcon } from "lucide-react";
import { useEffect, useImperativeHandle, useState, type Ref } from "react";

interface BlockItem {
  title: string;
  words: string;
  icon: LucideIcon;
  run: (editor: Editor, range: Range) => void;
}

const at = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);

const BLOCKS: BlockItem[] = [
  { title: "Text", words: "paragraph plain", icon: Pilcrow, run: (e, r) => at(e, r).setParagraph().run() },
  { title: "Large heading", words: "h1 title", icon: Heading1, run: (e, r) => at(e, r).setHeading({ level: 1 }).run() },
  { title: "Medium heading", words: "h2 section", icon: Heading2, run: (e, r) => at(e, r).setHeading({ level: 2 }).run() },
  { title: "Small heading", words: "h3", icon: Heading3, run: (e, r) => at(e, r).setHeading({ level: 3 }).run() },
  { title: "Checklist", words: "todo task", icon: ListChecks, run: (e, r) => at(e, r).toggleTaskList().run() },
  { title: "Bulleted list", words: "ul points", icon: List, run: (e, r) => at(e, r).toggleBulletList().run() },
  { title: "Numbered list", words: "ol ordered", icon: ListOrdered, run: (e, r) => at(e, r).toggleOrderedList().run() },
  { title: "Quote", words: "blockquote", icon: Quote, run: (e, r) => at(e, r).setBlockquote().run() },
  { title: "Code", words: "snippet pre", icon: Code, run: (e, r) => at(e, r).setCodeBlock().run() },
  { title: "Divider", words: "line rule hr", icon: Minus, run: (e, r) => at(e, r).setHorizontalRule().run() },
];

interface Handle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

function SlashMenu({ items, command, clientRect, ref }: SuggestionProps<BlockItem> & { ref?: Ref<Handle> }) {
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [items]);
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (items.length === 0) return false;
      if (event.key === "ArrowDown") setActive((active + 1) % items.length);
      else if (event.key === "ArrowUp") setActive((active + items.length - 1) % items.length);
      else if (event.key === "Enter" || event.key === "Tab") command(items[active]!);
      else return false;
      return true;
    },
  }));

  const rect = clientRect?.();
  if (!rect || items.length === 0) return null;
  const height = items.length * 36 + 12;
  const above = rect.bottom + height + 8 > innerHeight && rect.top > height;
  return (
    <div
      className="menu slash"
      role="listbox"
      aria-label="Insert a block"
      style={{ left: Math.min(rect.left, innerWidth - 228), top: above ? rect.top - height - 6 : rect.bottom + 6 }}
    >
      {items.map((item, i) => (
        <button
          key={item.title}
          type="button"
          role="option"
          aria-selected={i === active}
          onPointerMove={() => setActive(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            command(item);
          }}
        >
          <item.icon size={16} aria-hidden /> {item.title}
        </button>
      ))}
    </div>
  );
}

export const SlashCommands = Extension.create({
  name: "slashCommands",
  addProseMirrorPlugins() {
    return [
      Suggestion<BlockItem>({
        editor: this.editor,
        char: "/",
        allow: ({ editor }) => editor.isEditable && !editor.isActive("codeBlock"),
        items: ({ query }) => {
          const q = query.toLowerCase();
          return BLOCKS.filter((b) => `${b.title} ${b.words}`.toLowerCase().includes(q));
        },
        command: ({ editor, range, props }) => props.run(editor, range),
        render: () => {
          let view: ReactRenderer<Handle, SuggestionProps<BlockItem>> | null = null;
          return {
            onStart: (props) => {
              view = new ReactRenderer(SlashMenu, { props, editor: props.editor });
              document.body.append(view.element);
            },
            onUpdate: (props) => view?.updateProps(props),
            onKeyDown: (props) => (props.event.key === "Escape" ? false : (view?.ref?.onKeyDown(props) ?? false)),
            onExit: () => {
              view?.element.remove();
              view?.destroy();
              view = null;
            },
          };
        },
      }),
    ];
  },
});
