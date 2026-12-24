import { generateKeyBetween } from "fractional-indexing";

export interface Placed {
  id: string;
  pos: string;
}

/** Two people can pick the same position at the same moment, so the ID breaks ties. */
export function byPos(a: Placed, b: Placed): number {
  if (a.pos !== b.pos) return a.pos < b.pos ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** A position for inserting at `index` in an already sorted list that excludes the moved item. */
export function posAt(sorted: Placed[], index: number): string {
  const before = index > 0 ? sorted[index - 1]!.pos : null;
  let next = index;
  // Skip neighbours that share the same position, because nothing fits between equal keys.
  while (next < sorted.length && before !== null && sorted[next]!.pos <= before) next++;
  return generateKeyBetween(before, sorted[next]?.pos ?? null);
}
