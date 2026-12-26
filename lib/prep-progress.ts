type Checked = { checkedByName: string; checkedAt: number };
type Packed = {
  quantity: number;
  temperatureCelsius: number | null;
  packedByName: string;
  packedAt: number;
};
type Key = { productId: string; unitId: string };

// Adds what is checked and packed to a plan's items. A changed total or
// quantity reopens the item.
export function withPrepProgress<
  Store extends { locationId: string; quantity: number },
  Item extends Key & { total: number; stores: Store[] },
>(
  items: (Item & { stores: Store[] })[],
  progress: {
    checks: (Key & { total: number } & Checked)[];
    packings: (Key & {
      deliveryLocationId: string;
      // The ordered quantity it was packed for.
      orderedQuantity: number;
      packed: Packed;
    })[];
  },
) {
  const checks = new Map(
    progress.checks.map((row) => [`${row.productId}:${row.unitId}`, row]),
  );
  const packings = new Map(
    progress.packings.map((row) => [
      `${row.deliveryLocationId}:${row.productId}:${row.unitId}`,
      row,
    ]),
  );
  return items.map(
    (
      item,
    ): Omit<Item, "stores" | "checked"> & {
      stores: (Store & { packed: Packed | null })[];
      checked: Checked | null;
    } => {
      const key = `${item.productId}:${item.unitId}`;
      const check = checks.get(key);
      return {
        ...item,
        stores: item.stores.map((store) => {
          const row = packings.get(`${store.locationId}:${key}`);
          return {
            ...store,
            packed: row?.orderedQuantity === store.quantity ? row.packed : null,
          };
        }),
        checked:
          check?.total === item.total
            ? { checkedByName: check.checkedByName, checkedAt: check.checkedAt }
            : null,
      };
    },
  );
}
