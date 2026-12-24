import type { JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { documentExtensions } from "./extensions";

/** Turns a page into Markdown. Loaded only when someone exports. */
export function toMarkdown(title: string, content: JSONContent): string {
  const body = new MarkdownManager({ extensions: documentExtensions }).serialize(content).trim();
  return `# ${title || "Untitled"}\n\n${body}\n`;
}
