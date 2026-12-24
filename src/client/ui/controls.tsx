import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface MenuProps {
  label: string;
  icon: ReactNode;
  className?: string;
  children: (close: () => void) => ReactNode;
}

export function Menu({ label, icon, className = "icon-button", children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open || !panel.current || !button.current) return;
    const anchor = button.current.getBoundingClientRect();
    const box = panel.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchor.left, innerWidth - box.width - 8));
    const below = anchor.bottom + 4;
    const top = below + box.height > innerHeight - 8 ? Math.max(8, anchor.top - box.height - 4) : below;
    panel.current.style.left = `${left}px`;
    panel.current.style.top = `${top}px`;
    panel.current.querySelector<HTMLElement>("button, a, select, input")?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!panel.current?.contains(at) && !button.current?.contains(at)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        close();
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = [...(panel.current?.querySelectorAll<HTMLElement>("button, a") ?? [])];
      const now = items.indexOf(document.activeElement as HTMLElement);
      if (now < 0) return;
      e.preventDefault();
      items[(now + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  return (
    <>
      <button ref={button} type="button" className={className} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon}
      </button>
      {open && (
        <div ref={panel} className="menu">
          {children(close)}
        </div>
      )}
    </>
  );
}

interface DialogProps {
  label: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ label, className = "", onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

interface DraftProps {
  value: string;
  label: string;
  onSave: (value: string) => void;
  multiline?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  maxLength?: number;
  required?: boolean;
  autoFocus?: boolean;
}

/** A field that saves shortly after you stop typing and never overwrites what you are typing. */
export function DraftField({ value, label, onSave, multiline, required, ...rest }: DraftProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ draft, value, onSave });
  latest.current = { draft, value, onSave };

  const save = () => {
    const now = latest.current;
    if (now.draft === null || now.draft === now.value) return;
    if (required && now.draft.trim() === "") return;
    now.onSave(now.draft);
  };

  useEffect(() => {
    if (draft === null) return;
    const timer = setTimeout(save, 500);
    return () => clearTimeout(timer);
  }, [draft]);
  useEffect(() => save, []);

  const props = {
    ...rest,
    "aria-label": label,
    value: draft ?? value,
    readOnly: rest.disabled,
    disabled: undefined,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: () => {
      save();
      setDraft(null);
    },
  };
  if (multiline) return <textarea {...props} rows={3} />;
  return <input {...props} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />;
}

export function timeAgo(at: number): string {
  const seconds = Math.round((Date.now() - at) / 1000);
  if (seconds < 45) return "just now";
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["day", 86400], ["hour", 3600], ["minute", 60]];
  if (seconds > 7 * 86400) return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const [unit, size] = units.find(([, s]) => seconds >= s) ?? ["minute", 60];
  return new Intl.RelativeTimeFormat(undefined, { style: "short" }).format(-Math.max(1, Math.round(seconds / size)), unit);
}
