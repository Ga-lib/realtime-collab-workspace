import { create } from "zustand";

const useToasts = create<{ list: { id: number; text: string }[] }>(() => ({ list: [] }));
let next = 1;

export function toast(text: string) {
  const id = next++;
  useToasts.setState((s) => ({ list: [...s.list.filter((t) => t.text !== text).slice(-2), { id, text }] }));
  setTimeout(() => useToasts.setState((s) => ({ list: s.list.filter((t) => t.id !== id) })), 5000);
}

export function Toasts() {
  const list = useToasts((s) => s.list);
  return (
    <div className="toasts" role="status">
      {list.map((t) => (
        <p key={t.id}>{t.text}</p>
      ))}
    </div>
  );
}
