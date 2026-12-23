import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { updateLoadedQueries } from "@/lib/optimistic";

// Shows Prepplan changes at once. The server's answer replaces them.

type Data = NonNullable<FunctionReturnType<typeof api.prepPlans.getPlan>>;
type Plan = NonNullable<Data["plan"]>;
type Item = Plan["items"][number];

function updatePlans(
  store: OptimisticLocalStore,
  change: (plan: Plan) => Plan,
) {
  updateLoadedQueries(store, api.prepPlans.getPlan, (data) => {
    if (!data?.plan) return data;
    const plan = change(data.plan);
    return plan === data.plan ? data : { ...data, plan };
  });
}

function updateItems(
  store: OptimisticLocalStore,
  matches: (item: Item, plan: Plan) => boolean,
  change: (item: Item) => Item,
) {
  updatePlans(store, (plan) =>
    plan.items.some((item) => matches(item, plan))
      ? {
          ...plan,
          items: plan.items.map((item) =>
            matches(item, plan) ? change(item) : item,
          ),
        }
      : plan,
  );
}

type Progress = FunctionReturnType<typeof api.prepPlans.getProgress>;

function updateProgress(
  store: OptimisticLocalStore,
  { locationId, date }: { locationId: string; date: string },
  change: (progress: Progress) => Progress,
) {
  updateLoadedQueries(store, api.prepPlans.getProgress, (progress, args) => {
    const plan = store.getQuery(api.prepPlans.getPlan, args)?.plan;
    return plan?.locationId === locationId && plan.deliveryDate === date
      ? change(progress)
      : progress;
  });
}

export function showChecked(userName: string) {
  return (
    store: OptimisticLocalStore,
    args: FunctionArgs<typeof api.prepPlans.setChecked>,
  ) => {
    const { productId, unitId, total } = args;
    updateProgress(store, args, (progress) => ({
      ...progress,
      checks: [
        ...progress.checks.filter(
          (row) => row.productId !== productId || row.unitId !== unitId,
        ),
        ...(args.checked
          ? [
              {
                productId,
                unitId,
                total,
                checkedByName: userName,
                checkedAt: Date.now(),
              },
            ]
          : []),
      ],
    }));
  };
}

export function showPacked(userName: string) {
  return (
    store: OptimisticLocalStore,
    args: FunctionArgs<typeof api.prepPlans.setPacked>,
  ) => {
    const { deliveryLocationId, productId, unitId, quantity } = args;
    updateProgress(store, args, (progress) => ({
      ...progress,
      packings: [
        ...progress.packings.filter(
          (row) =>
            row.deliveryLocationId !== deliveryLocationId ||
            row.productId !== productId ||
            row.unitId !== unitId,
        ),
        ...(args.packed
          ? [
              {
                deliveryLocationId,
                productId,
                unitId,
                orderedQuantity: quantity,
                packed: {
                  quantity: args.packedQuantity ?? quantity,
                  temperatureCelsius: args.temperatureCelsius ?? null,
                  packedByName: userName,
                  packedAt: Date.now(),
                },
              },
            ]
          : []),
      ],
    }));
  };
}

export function showDisplayUnit(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof api.prepPlans.setDisplayUnit>,
) {
  updateItems(
    store,
    (item) => item.productId === args.productId && item.units.length > 0,
    (item) => ({ ...item, displayUnitId: args.unitId }),
  );
}

export function showUnitEnabled(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof api.internalOrders.setProductUnitEnabled>,
) {
  updateItems(
    store,
    (item, plan) =>
      plan.locationId === args.locationId && item.productId === args.productId,
    (item) => ({
      ...item,
      orderUnits: item.orderUnits.map((unit) =>
        unit.unitId === args.unitId ? { ...unit, enabled: args.enabled } : unit,
      ),
    }),
  );
}

export function showPrepOrder(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof api.prepPlans.setPrepOrder>,
) {
  // Only the server knows the automatic order.
  if (!args.productIds.length) return;
  const rank = new Map(args.productIds.map((id, index) => [id, index]));
  const position = (item: Item) => rank.get(item.productId) ?? Infinity;
  updatePlans(store, (plan) =>
    plan.locationId === args.locationId
      ? {
          ...plan,
          customOrder: true,
          items: plan.items.toSorted((a, b) => position(a) - position(b) || 0),
        }
      : plan,
  );
}

export function showDeliveryOrder(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof api.prepPlans.setDeliveryOrder>,
) {
  updateLoadedQueries(store, api.prepPlans.getPlan, (data) =>
    data && {
      ...data,
      suppliers: data.suppliers.map((supplier) =>
        supplier.locationId === args.locationId
          ? { ...supplier, deliveryLocationOrder: args.locationIds }
          : supplier,
      ),
    },
  );
}
