import { Collaboration } from "@tiptap/extension-collaboration";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import type { Page, PageVersion } from "../../shared/model";
import { DOC_FIELD } from "../../shared/protocol";
import { api } from "../api";
import { memberNow, useWorkspace } from "../app/store";
import { Dialog, timeAgo } from "../ui/controls";
import { toast } from "../ui/toast";
import { documentExtensions } from "./extensions";

interface Props {
  page: Page;
  editor: Editor;
  canRestore: boolean;
  onClose: () => void;
}

export default function HistoryDialog({ page, editor, canRestore, onClose }: Props) {
  const workspaceId = useWorkspace((s) => s.id);
  const [versions, setVersions] = useState<PageVersion[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [state, setState] = useState<Uint8Array | null>(null);
  const preview = useRef<Editor | null>(null);

  useEffect(() => {
    api.versions(workspaceId, page.id).then(
      ({ versions: list }) => {
        setVersions(list);
        setPicked(list[0]?.id ?? null);
      },
      (error: Error) => {
        toast(error.message);
        onClose();
      },
    );
  }, [workspaceId, page.id]);

  useEffect(() => {
    if (picked === null) return;
    let current = true;
    setState(null);
    api.version(workspaceId, page.id, picked).then((data) => current && setState(data), (error: Error) => toast(error.message));
    return () => {
      current = false;
    };
  }, [workspaceId, page.id, picked]);

  const restore = async () => {
    const content = preview.current?.getJSON();
    if (!content) return;
    try {
      await api.saveVersion(workspaceId, page.id);
    } catch (error) {
      return toast((error as Error).message);
    }
    // Restoring is an ordinary edit, so it merges with what others type at the same moment.
    editor.commands.setContent(content);
    onClose();
    toast("Version restored. The text from before is in the history.");
  };

  return (
    <Dialog label="Version history" className="history" onClose={onClose}>
      <header>
        <h2>Version history</h2>
        {canRestore && picked !== null && <button type="button" className="button small" disabled={!state} onClick={restore}>Restore this version</button>}
        <button type="button" className="icon-button" aria-label="Close history" onClick={onClose}><X size={18} /></button>
      </header>
      {versions === null && <p className="quiet" role="status">Loading…</p>}
      {versions?.length === 0 && <p className="quiet">No versions yet. While people write, a version is kept every 10 minutes.</p>}
      {versions && versions.length > 0 && (
        <>
          <ul>
            {versions.map((v) => (
              <li key={v.id}>
                <button type="button" aria-current={v.id === picked || undefined} onClick={() => setPicked(v.id)}>
                  <strong>{new Date(v.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</strong>
                  <small>{v.authors.length > 0 ? v.authors.map((a) => memberNow(a).name).join(", ") : "Starting text"}, {timeAgo(v.createdAt)}</small>
                </button>
              </li>
            ))}
          </ul>
          <div className="history-text">
            {state ? <Preview key={picked} state={state} onReady={(e) => (preview.current = e)} /> : <p className="quiet">Loading…</p>}
          </div>
        </>
      )}
    </Dialog>
  );
}

function Preview({ state, onReady }: { state: Uint8Array; onReady: (editor: Editor | null) => void }) {
  const doc = useMemo(() => {
    const made = new Y.Doc();
    Y.applyUpdate(made, state);
    return made;
  }, [state]);
  const editor = useEditor({
    extensions: [...documentExtensions, Collaboration.configure({ document: doc, field: DOC_FIELD })],
    editable: false,
    editorProps: { attributes: { class: "prose", role: "document", "aria-label": "Text of this version" } },
  }, [doc]);
  useEffect(() => {
    onReady(editor);
    return () => onReady(null);
  }, [editor]);
  return <EditorContent editor={editor} />;
}
