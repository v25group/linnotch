// The order of the dock's tabs. A saved order is only a list of ids: tabs it doesn't know (added in
// a later version) go next to the neighbour they have by default, and ids that are gone are dropped.
export function ordered<T extends string>(saved: unknown, all: T[]): T[] {
  const known = Array.isArray(saved) ? all.filter((id) => saved.includes(id)).sort((a, b) => saved.indexOf(a) - saved.indexOf(b)) : [];
  if (!known.length) return [...all];
  all.forEach((id, i) => {
    if (known.includes(id)) return;
    known.splice(i === 0 ? 0 : known.indexOf(all[i - 1]) + 1, 0, id);
  });
  return known;
}

/** The whole order after the tabs that show were put in the order `shown`. Hidden ones keep their place. */
export function reorder<T extends string>(order: T[], shown: T[]): T[] {
  const next = [...shown];
  return order.map((id) => (shown.includes(id) ? next.shift()! : id));
}

/** `id` moved one place, for the arrow keys. */
export function step<T extends string>(list: T[], id: T, by: -1 | 1): T[] {
  const from = list.indexOf(id), to = from + by;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
