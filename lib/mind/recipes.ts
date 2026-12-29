/** Puts the items named in `order` in that order. All others keep their place. */
export function applyOrder<Item, Id>(
  items: readonly Item[],
  idOf: (item: Item) => Id | null,
  order: readonly Id[],
): Item[] {
  const byId = new Map(items.map((item) => [idOf(item), item]));
  const wanted = order.filter((id) => byId.has(id));
  const moving = new Set<Id | null>(wanted);
  let next = 0;
  return items.map((item) => (moving.has(idOf(item)) ? byId.get(wanted[next++])! : item));
}
