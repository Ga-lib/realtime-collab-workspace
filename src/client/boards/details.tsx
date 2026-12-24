import { CalendarDays } from "lucide-react";
import { LABELS, type Priority } from "../../shared/model";

export const PRIORITY_NAMES: Record<Priority, string> = { none: "No priority", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };

/** Priority is shown by filled bars, because colour is reserved for people. */
export function PriorityMark({ priority }: { priority: Priority }) {
  const level = LABELS.indexOf(priority);
  if (level === 0) return null;
  return (
    <span className="meta" data-urgent={priority === "urgent" || undefined}>
      <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => <rect key={n} x={(n - 1) * 3.6} y={12 - n * 3} width="2.6" height={n * 3} opacity={n <= level ? 1 : 0.22} />)}
      </svg>
      {PRIORITY_NAMES[priority]}
    </span>
  );
}

export function DueDate({ day }: { day: string }) {
  const today = new Date();
  const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const text = new Date(`${day}T00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <span className="meta" data-late={day < local || undefined}>
      <CalendarDays size={13} aria-hidden /> {day === local ? "Today" : day < local ? `${text}, late` : text}
    </span>
  );
}
