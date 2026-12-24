import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { Bold, Code, Heading2, Italic, Link2, ListChecks, MessageSquarePlus, Strikethrough } from "lucide-react";

interface Props {
  editor: Editor;
  canEdit: boolean;
  canComment: boolean;
  onComment: () => void;
}

function setLink(editor: Editor) {
  if (editor.isActive("link")) return void editor.chain().focus().unsetLink().run();
  const href = prompt("Link address")?.trim();
  if (href) editor.chain().focus().setLink({ href: /^[a-z]+:/i.test(href) ? href : `https://${href}` }).run();
}

export function Toolbar({ editor, canEdit, canComment, onComment }: Props) {
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"), italic: e.isActive("italic"), strike: e.isActive("strike"), code: e.isActive("code"),
      heading: e.isActive("heading"), task: e.isActive("taskList"), link: e.isActive("link"),
    }),
  });
  const button = (label: string, icon: React.ReactNode, pressed: boolean, run: () => void) => (
    <button type="button" className="icon-button" aria-label={label} title={label} aria-pressed={pressed} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {icon}
    </button>
  );
  return (
    <BubbleMenu
      editor={editor}
      className="toolbar"
      options={{ placement: "top", offset: 8 }}
      shouldShow={({ state: { doc, selection } }) => doc.textBetween(selection.from, selection.to, " ").trim() !== "" && !editor.isActive("codeBlock") && (canEdit || canComment)}
    >
      {canEdit && (
        <>
          {button("Bold", <Bold size={16} />, on.bold, () => editor.chain().focus().toggleBold().run())}
          {button("Italic", <Italic size={16} />, on.italic, () => editor.chain().focus().toggleItalic().run())}
          {button("Strikethrough", <Strikethrough size={16} />, on.strike, () => editor.chain().focus().toggleStrike().run())}
          {button("Code", <Code size={16} />, on.code, () => editor.chain().focus().toggleCode().run())}
          {button("Link", <Link2 size={16} />, on.link, () => setLink(editor))}
          {button("Heading", <Heading2 size={16} />, on.heading, () => editor.chain().focus().toggleHeading({ level: 2 }).run())}
          {button("Checklist", <ListChecks size={16} />, on.task, () => editor.chain().focus().toggleTaskList().run())}
        </>
      )}
      {canComment && button("Comment", <MessageSquarePlus size={16} />, false, onComment)}
    </BubbleMenu>
  );
}
