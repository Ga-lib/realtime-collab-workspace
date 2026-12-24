import type { Person } from "../../shared/model";

export const personColor = (color: number) => (color < 0 ? "var(--muted)" : `var(--person-${color})`);

function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const letters = words.length > 1 ? [words[0]!, words.at(-1)!] : [words[0]!];
  return letters.map((w) => [...w][0] ?? "").join("").toUpperCase();
}

export function Avatar({ person, size = 24, label = true }: { person: Person; size?: number; label?: boolean }) {
  return (
    <span
      className="avatar"
      style={{ background: personColor(person.color), width: size, height: size, fontSize: Math.max(11, size * 0.45) }}
      {...(label ? { role: "img", "aria-label": person.name, title: person.name } : { "aria-hidden": true })}
    >
      {initials(person.name)}
    </span>
  );
}

export function AvatarStack({ people, max = 4, size = 24 }: { people: Person[]; max?: number; size?: number }) {
  if (people.length === 0) return null;
  const extra = people.length - max;
  return (
    <span className="avatar-stack">
      {people.slice(0, max).map((p) => (
        <Avatar key={p.id} person={p} size={size} />
      ))}
      {extra > 0 && <span className="avatar-more">+{extra}</span>}
    </span>
  );
}

export function Mark({ size = 22 }: { size?: number }) {
  return (
    <span className="mark" style={{ width: size, height: size }} aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <i key={i} style={{ background: `var(--person-${i})` }} />
      ))}
    </span>
  );
}
