import { Columns3, FileText, SquareKanban } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { Dialog } from "../ui/controls";
import { useWorkspace } from "./store";

interface Hit {
  key: string;
  icon: ReactNode;
  title: string;
  detail: string;
  href: string;
  score: number;
}

export function SearchDialog({ onClose }: { onClose: () => void }) {
  const id = useWorkspace((s) => s.id);
  const tables = useWorkspace((s) => s.tables);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const [, navigate] = useLocation();

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    const score = (title: string, text: string) => {
      const t = title.toLowerCase();
      return !q ? 1 : t.startsWith(q) ? 3 : t.includes(q) ? 2 : text.toLowerCase().includes(q) ? 1 : 0;
    };
    const out: Hit[] = [];
    for (const p of Object.values(tables.page)) {
      if (p.deletedAt) continue;
      out.push({ key: p.id, icon: <FileText size={16} aria-hidden />, title: p.title || "Untitled", detail: excerpt(p.text, q), href: `/w/${id}/p/${p.id}`, score: score(p.title, p.text) });
    }
    for (const b of Object.values(tables.board)) out.push({ key: b.id, icon: <Columns3 size={16} aria-hidden />, title: b.title, detail: "Board", href: `/w/${id}/b/${b.id}`, score: score(b.title, "") });
    if (q) {
      for (const c of Object.values(tables.card)) {
        out.push({ key: c.id, icon: <SquareKanban size={16} aria-hidden />, title: c.title, detail: `Card in ${tables.board[c.boardId]?.title ?? "a board"}`, href: `/w/${id}/b/${c.boardId}?card=${c.id}`, score: score(c.title, c.description) });
      }
    }
    return out.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
  }, [tables, query, id]);

  const open = (hit: Hit | undefined) => {
    if (!hit) return;
    navigate(hit.href);
    onClose();
  };

  return (
    <Dialog label="Search" className="search" onClose={onClose}>
      <input
        autoFocus type="search" aria-label="Search pages, boards and cards" placeholder="Search pages, boards and cards" value={query}
        onChange={(e) => { setQuery(e.target.value); setPicked(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setPicked((picked + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length));
          }
          if (e.key === "Enter") open(hits[picked]);
        }}
      />
      <div role="listbox" aria-label="Results">
        {hits.map((hit, i) => (
          <button key={hit.key} type="button" role="option" aria-selected={i === picked} onPointerMove={() => setPicked(i)} onClick={() => open(hit)}>
            {hit.icon} <span><strong>{hit.title}</strong><small>{hit.detail}</small></span>
          </button>
        ))}
        {hits.length === 0 && <p className="quiet">Nothing matches "{query}".</p>}
      </div>
    </Dialog>
  );
}

function excerpt(text: string, q: string): string {
  const at = q ? text.toLowerCase().indexOf(q) : 0;
  const start = Math.max(0, at - 30);
  return (start > 0 ? "…" : "") + text.slice(start, start + 90).replace(/\s+/g, " ");
}
