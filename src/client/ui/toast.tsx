import { create } from "zustand";

interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

const useToasts = create<{ list: Toast[] }>(() => ({ list: [] }));
let next = 1;

export function toast(text: string, action?: Toast["action"]) {
  const id = next++;
  useToasts.setState((s) => ({ list: [...s.list.filter((t) => t.text !== text).slice(-2), { id, text, action }] }));
  setTimeout(() => dismiss(id), action ? 9000 : 5000);
}

const dismiss = (id: number) => useToasts.setState((s) => ({ list: s.list.filter((t) => t.id !== id) }));

export function Toasts() {
  const list = useToasts((s) => s.list);
  return (
    <div className="toasts" role="status">
      {list.map((t) => (
        <p key={t.id}>
          {t.text}
          {t.action && <button type="button" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
        </p>
      ))}
    </div>
  );
}
