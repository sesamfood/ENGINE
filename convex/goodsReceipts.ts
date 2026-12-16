import { activeProductUnit } from "./lib/productUnits";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { claimStorageForOrganization } from "./lib/storageOwnership";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { recordAudit } from "./lib/audit";
import {
  requireGoodsReceiptRegistrar,
  requireGoodsReceiptSettings,
  requireLocationAccess,
} from "./lib/auth";
import { requireOtherFeaturesUnlocked } from "./lib/countLock";
import {
  dashboardSummaryTimeZone,
  reconcileDashboardSummary,
} from "./lib/dashboardSummaries";
import {
  getLocationProductAccess,
  locationHasProduct,
} from "./lib/locationProducts";
import {
  activeProductCatalogValidator,
  listActiveProductPage,
  listLocationActiveProductCatalog,
} from "./lib/productCatalog";
import { addStock, normalizeStock } from "./lib/stock";
import { compareWithOrder, receivedDiffers } from "./lib/receiptLines";
import { requireTemperature, transferAggregates } from "./lib/transferAggregates";

const MAX_TRANSFER_ITEMS = 200;
const MAX_MANUAL_RECEIPT_ITEMS = 200;
const MAX_PENDING_TRANSFERS = 100;
const MAX_PENDING_ORDERS = 100;
const MAX_ORDER_LINES = 500;
const MAX_COMMENT_LENGTH = 500;
const MAX_PHOTO_SIZE = 10 * 1024 * 1024;
const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
const IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

const settingsValidator = v.object({
  transferDeliveryNotePhotoEnabled: v.boolean(),
});

const pendingTransferValidator = v.object({
  id: v.id("transfers"),
  transferredAt: v.number(),
  fromLocationName: v.string(),
  toLocationName: v.string(),
  responsibleName: v.string(),
  comment: v.union(v.string(), v.null()),
  itemCount: v.number(),
  totalQuantity: v.number(),
  // The sender sent something else than the internal order asked for.
  sentQuantityChanged: v.boolean(),
});

const receiptItemValidator = v.object({
  id: v.id("transferItems"),
  productId: v.id("products"),
  productName: v.string(),
  imageUrl: v.union(v.string(), v.null()),
  unitId: v.id("units"),
  unitName: v.string(),
  quantity: v.number(),
  factorToDefault: v.number(),
  orderedQuantity: v.union(v.number(), v.null()),
  // Set for temperature tracked Produkter, which the receiver must measure too.
  maxTemperatureCelsius: v.union(v.number(), v.null()),
  sentTemperatureCelsius: v.union(v.number(), v.null()),
});

const receiptDetailValidator = v.union(
  v.object({
    kind: v.literal("pending"),
    transfer: pendingTransferValidator.extend({
      toLocationId: v.id("locations"),
      items: v.array(receiptItemValidator),
    }),
    products: v.array(activeProductCatalogValidator),
    settings: settingsValidator,
  }),
  v.object({ kind: v.literal("registered") }),
  v.null(),
);

const receiptItemInputValidator = v.object({
  transferItemId: v.id("transferItems"),
  unitId: v.id("units"),
  quantity: v.number(),
});

const catalogReceiptItemInputValidator = v.object({
  productId: v.id("products"),
  unitId: v.id("units"),
  quantity: v.number(),
});

const pendingOrderValidator = v.object({
  id: v.id("orders"),
  createdAt: v.number(),
  createdByName: v.string(),
  supplierName: v.union(v.string(), v.null()),
  itemCount: v.number(),
});

const manualReceiptOptionsValidator = v.object({
  locationName: v.string(),
  products: v.array(activeProductCatalogValidator),
  // Null when the requested order is no longer pending at this location.
  order: v.optional(
    v.union(
      pendingOrderValidator.extend({
        lines: v.array(
          v.object({
            productId: v.union(v.id("products"), v.null()),
            productName: v.string(),
            unitId: v.union(v.id("units"), v.null()),
            quantity: v.number(),
          }),
        ),
      }),
      v.null(),
    ),
  ),
});

function pendingOrder(order: Doc<"orders">) {
  return {
    id: order._id,
    createdAt: order.createdAt,
    createdByName: order.createdByName,
    supplierName: order.supplierName ?? null,
    itemCount: order.itemCount,
  };
}

type GoodsReceiptCtx = QueryCtx | MutationCtx;
type CatalogReceiptItemInput = Infer<typeof catalogReceiptItemInputValidator>;
type TransferReceiptItemInput = Infer<typeof receiptItemInputValidator>;

export async function settingsFor(ctx: GoodsReceiptCtx, organizationId: string) {
  const settings = await ctx.db
    .query("goodsReceiptSettings")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .unique();
  return {
    transferDeliveryNotePhotoEnabled:
      settings?.transferDeliveryNotePhotoEnabled ?? false,
  };
}

async function validateUnusedDeliveryNote(
  ctx: MutationCtx,
  organizationId: string,
  storageId: Id<"_storage">,
) {
  await claimStorageForOrganization(ctx, organizationId, storageId);
  const [file, transfer, manualReceipt] = await Promise.all([
    ctx.db.system.get("_storage", storageId),
    ctx.db
      .query("transfers")
      .withIndex("by_deliveryNoteStorageId", (q) =>
        q.eq("deliveryNoteStorageId", storageId),
      )
      .unique(),
    ctx.db
      .query("manualGoodsReceipts")
      .withIndex("by_deliveryNoteStorageId", (q) =>
        q.eq("deliveryNoteStorageId", storageId),
      )
      .unique(),
  ]);
  if (transfer || manualReceipt) {
    throw new ConvexError("Billedet er allerede knyttet til en registrering");
  }
  if (
    !file?.contentType ||
    !IMAGE_TYPES.has(file.contentType) ||
    file.size > MAX_PHOTO_SIZE
  ) {
    throw new ConvexError(
      "Brug et JPEG-, PNG-, WebP- eller AVIF-billede på højst 10 MB",
    );
  }
}

async function resolveCatalogReceiptItems({
  ctx,
  organizationId,
  locationId,
  items,
  existingPairKeys = new Set<string>(),
}: {
  ctx: MutationCtx;
  organizationId: string;
  locationId: Id<"locations">;
  items: CatalogReceiptItemInput[];
  existingPairKeys?: ReadonlySet<string>;
}) {
  const productAccess = await getLocationProductAccess(
    ctx,
    organizationId,
    locationId,
  );
  const pairKeys = new Set(existingPairKeys);
  const resolvedItems: Array<{
    productId: Id<"products">;
    productName: string;
    unitId: Id<"units">;
    unitName: string;
    quantity: number;
    factorToDefault: number;
    defaultQuantity: number;
    maxTemperatureCelsius?: number;
  }> = [];

  for (const item of items) {
    if (
      !locationHasProduct(productAccess, item.productId)
    ) {
      throw new ConvexError("Produktet bruges ikke på den valgte lokation");
    }
    const quantity = normalizeStock(item.quantity);
    if (!Number.isFinite(item.quantity) || quantity <= 0) {
      throw new ConvexError("Mængden skal være større end nul");
    }
    const pairKey = `${item.productId}:${item.unitId}`;
    if (pairKeys.has(pairKey)) {
      throw new ConvexError("Hver produktlinje kan kun tilføjes én gang");
    }
    pairKeys.add(pairKey);

    const product = await ctx.db.get("products", item.productId);
    const resolvedUnit = await activeProductUnit(ctx, organizationId, product, item.unitId);
    const productUnit = resolvedUnit?.productUnit;
    const unit = resolvedUnit?.unit;
    if (
      !product ||
      product.organizationId !== organizationId ||
      product.status !== "active" ||
      !productUnit ||
      !unit ||
      unit.organizationId !== organizationId
    ) {
      throw new ConvexError("Produktet eller enheden blev ikke fundet");
    }

    const defaultQuantity = normalizeStock(
      quantity * productUnit.factorToDefault,
    );
    if (defaultQuantity <= 0) {
      throw new ConvexError("Produktets lageromregning er ugyldig");
    }
    resolvedItems.push({
      productId: product._id,
      productName: product.name,
      unitId: unit._id,
      unitName: unit.name,
      quantity,
      factorToDefault: productUnit.factorToDefault,
      defaultQuantity,
      maxTemperatureCelsius: product.maxTemperatureCelsius,
    });
  }

  return resolvedItems;
}

async function resolveTransferReceiptItems({
  ctx,
  organizationId,
  currentItems,
  items,
}: {
  ctx: MutationCtx;
  organizationId: string;
  currentItems: Doc<"transferItems">[];
  items: TransferReceiptItemInput[];
}) {
  const submitted = new Map<Id<"transferItems">, TransferReceiptItemInput>();
  for (const item of items) {
    if (submitted.has(item.transferItemId)) {
      throw new ConvexError("Hver produktlinje må kun registreres én gang");
    }
    submitted.set(item.transferItemId, item);
  }

  const pairKeys = new Set<string>();
  const resolvedItems: Array<{
    item: Doc<"transferItems">;
    unitId: Id<"units">;
    unitName: string;
    quantity: number;
    factorToDefault: number;
    defaultQuantity: number;
  }> = [];

  for (const item of currentItems) {
    const input = submitted.get(item._id);
    if (!input) {
      throw new ConvexError(
        "Transferen er ændret. Genindlæs varemodtagelsen og prøv igen",
      );
    }
    if (
      item.factorToDefault === undefined ||
      !Number.isFinite(item.factorToDefault) ||
      item.factorToDefault <= 0
    ) {
      throw new ConvexError("Transferens lageromregning mangler");
    }

    let unitId = item.unitId;
    let unitName = item.unitName;
    let factorToDefault = item.factorToDefault;
    if (input.unitId !== item.unitId) {
      const productUnit = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", item.productId)
            .eq("unitId", input.unitId),
        )
        .unique();
      const unit = productUnit ? await ctx.db.get("units", input.unitId) : null;
      if (
        !productUnit ||
        !unit ||
        unit.organizationId !== organizationId ||
        !Number.isFinite(productUnit.factorToDefault) ||
        productUnit.factorToDefault <= 0
      ) {
        throw new ConvexError("Produktet eller enheden blev ikke fundet");
      }
      unitId = unit._id;
      unitName = unit.name;
      factorToDefault = productUnit.factorToDefault;
    }

    const pairKey = `${item.productId}:${unitId}`;
    if (pairKeys.has(pairKey)) {
      throw new ConvexError("Hver produktlinje må kun registreres én gang");
    }
    pairKeys.add(pairKey);

    const quantity = normalizeStock(input.quantity);
    const defaultQuantity = normalizeStock(quantity * factorToDefault);
    if (!Number.isFinite(input.quantity) || quantity < 0) {
      throw new ConvexError(
        `Den modtagne mængde for ${item.productName} må ikke være negativ`,
      );
    }

    resolvedItems.push({
      item,
      unitId,
      unitName,
      quantity,
      factorToDefault,
      defaultQuantity,
    });
  }

  return resolvedItems;
}

// The receiver follows the sender's rules: every received temperature tracked
// Produkt needs a measurement, and one above the maximum needs a comment.
function receiverTemperatures(
  items: readonly {
    productId: Id<"products">;
    productName: string;
    quantity: number;
    maxTemperatureCelsius?: number;
  }[],
  inputs: readonly { productId: Id<"products">; temperatureCelsius: number }[],
  comment: string | undefined,
) {
  const temperatures = new Map<Id<"products">, number>();
  for (const { productId, temperatureCelsius } of inputs) {
    if (temperatures.has(productId)) {
      throw new ConvexError("Et produkt må kun have én temperaturmåling");
    }
    if (!items.some((item) => item.productId === productId)) {
      throw new ConvexError("En temperaturmåling tilhører ikke transferen");
    }
    requireTemperature(temperatureCelsius);
    temperatures.set(productId, temperatureCelsius);
  }
  for (const item of items) {
    const maximum = item.maxTemperatureCelsius;
    if (maximum === undefined || item.quantity === 0) continue;
    const measured = temperatures.get(item.productId);
    if (measured === undefined) {
      throw new ConvexError(
        `Mål temperaturen for ${item.productName}. Genindlæs siden, hvis feltet mangler`,
      );
    }
    if (measured > maximum && !comment) {
      throw new ConvexError("Tilføj en kommentar til temperaturafvigelsen");
    }
  }
  return temperatures;
}

async function locationNames(ctx: QueryCtx, transfers: Doc<"transfers">[]) {
  const locationIds = [
    ...new Set(
      transfers.flatMap((transfer) => [
        transfer.fromLocationId,
        transfer.toLocationId,
      ]),
    ),
  ];
  const locations = await Promise.all(
    locationIds.map((locationId) => ctx.db.get("locations", locationId)),
  );
  return new Map(
    locationIds.map(
      (locationId, index) =>
        [locationId, locations[index]?.name ?? "Ukendt lokation"] as const,
    ),
  );
}

function pendingTransfer(
  transfer: Doc<"transfers">,
  names: ReadonlyMap<Id<"locations">, string>,
) {
  return {
    id: transfer._id,
    transferredAt: transfer.transferredAt,
    fromLocationName: names.get(transfer.fromLocationId) ?? "Ukendt lokation",
    toLocationName: names.get(transfer.toLocationId) ?? "Ukendt lokation",
    responsibleName: transfer.responsibleName,
    comment: transfer.comment ?? null,
    itemCount: transfer.itemCount ?? 0,
    totalQuantity: transfer.totalQuantity ?? 0,
    sentQuantityChanged: transfer.sentQuantityChanged === true,
  };
}

export const listPendingTransfers = query({
  args: { locationId: v.id("locations") },
  returns: v.object({
    transfers: v.array(
      pendingTransferValidator.extend({
        // Transfers without an internal order can be accepted as sent,
        // unless the receiver has to measure a temperature.
        quick: v.boolean(),
        needsTemperature: v.boolean(),
        items: v.array(
          v.object({
            id: v.id("transferItems"),
            productName: v.string(),
            unitId: v.id("units"),
            unitName: v.string(),
            quantity: v.number(),
          }),
        ),
      }),
    ),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptRegistrar(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const rows = await ctx.db
      .query("transfers")
      .withIndex(
        "by_organizationId_toLocationId_receiptStatus_transferredAt",
        (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("toLocationId", args.locationId)
            .eq("receiptStatus", "pending"),
      )
      .order("asc")
      .take(MAX_PENDING_TRANSFERS + 1);

    const visibleRows = rows.slice(0, MAX_PENDING_TRANSFERS);
    const names = await locationNames(ctx, visibleRows);
    const transfers = await Promise.all(
      visibleRows.map(async (transfer) => {
        const quick = !transfer.orderId;
        const items = quick
          ? await ctx.db
              .query("transferItems")
              .withIndex("by_organizationId_and_transferId", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("transferId", transfer._id),
              )
              .take(MAX_TRANSFER_ITEMS)
          : [];
        return {
          ...pendingTransfer(transfer, names),
          quick,
          needsTemperature: items.some(
            (item) =>
              item.maxTemperatureCelsius !== undefined && item.quantity > 0,
          ),
          items: items.map((item) => ({
            id: item._id,
            productName: item.productName,
            unitId: item.unitId,
            unitName: item.unitName,
            quantity: item.quantity,
          })),
        };
      }),
    );
    return {
      transfers,
      truncated: rows.length > MAX_PENDING_TRANSFERS,
    };
  },
});

export const listPendingOrders = query({
  args: { locationId: v.id("locations") },
  returns: v.object({
    orders: v.array(pendingOrderValidator),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptRegistrar(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const rows = await ctx.db
      .query("orders")
      .withIndex("by_organizationId_locationId_receiptStatus_createdAt", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", args.locationId)
          .eq("receiptStatus", "pending"),
      )
      .order("asc")
      .take(MAX_PENDING_ORDERS + 1);
    return {
      orders: rows.slice(0, MAX_PENDING_ORDERS).map(pendingOrder),
      truncated: rows.length > MAX_PENDING_ORDERS,
    };
  },
});

export const getTransferReceipt = query({
  args: { transferId: v.string(), omitCatalog: v.optional(v.boolean()) },
  returns: receiptDetailValidator,
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptRegistrar(ctx);
    const transferId = ctx.db.normalizeId("transfers", args.transferId);
    if (!transferId) return null;

    const transfer = await ctx.db.get("transfers", transferId);
    if (!transfer || transfer.organizationId !== auth.organizationId) {
      return null;
    }
    if (transfer.receiptStatus === "registered") {
      requireLocationAccess(auth, transfer.toLocationId);
      return { kind: "registered" } as const;
    }
    if (transfer.receiptStatus !== "pending") return null;
    requireLocationAccess(auth, transfer.toLocationId);

    const items = await ctx.db
      .query("transferItems")
      .withIndex("by_organizationId_and_transferId", (q) =>
        q
          .eq("organizationId", auth.organizationId)
          .eq("transferId", transfer._id),
      )
      .take(MAX_TRANSFER_ITEMS + 1);
    if (items.length > MAX_TRANSFER_ITEMS) {
      throw new ConvexError("Transferen har for mange produktlinjer");
    }

    const [products, productCatalog] = await Promise.all([
      Promise.all(
        [...new Set(items.map((item) => item.productId))].map((productId) =>
          ctx.db.get("products", productId),
        ),
      ),
      args.omitCatalog ? [] : listLocationActiveProductCatalog(
        ctx,
        auth.organizationId,
        transfer.toLocationId,
      ),
    ]);
    const imageUrls = new Map<Id<"products">, string | null>();
    for (const product of products) {
      if (!product || product.organizationId !== auth.organizationId) continue;
      imageUrls.set(
        product._id,
        product.imageStorageId
          ? await ctx.storage.getUrl(product.imageStorageId)
          : null,
      );
    }

    const names = await locationNames(ctx, [transfer]);
    return {
      kind: "pending",
      transfer: {
        ...pendingTransfer(transfer, names),
        toLocationId: transfer.toLocationId,
        items: items.map((item) => {
          if (
            item.factorToDefault === undefined ||
            !Number.isFinite(item.factorToDefault) ||
            item.factorToDefault <= 0
          ) {
            throw new ConvexError("Transferens lageromregning mangler");
          }
          return {
            id: item._id,
            productId: item.productId,
            productName: item.productName,
            imageUrl: imageUrls.get(item.productId) ?? null,
            unitId: item.unitId,
            unitName: item.unitName,
            quantity: item.quantity,
            factorToDefault: item.factorToDefault,
            orderedQuantity: item.orderedQuantity ?? null,
            maxTemperatureCelsius: item.maxTemperatureCelsius ?? null,
            sentTemperatureCelsius: item.temperatureCelsius ?? null,
          };
        }),
      },
      products: productCatalog,
      settings: await settingsFor(ctx, auth.organizationId),
    } as const;
  },
});

export const generatePhotoUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const { organizationId } = await requireGoodsReceiptRegistrar(ctx);
    const settings = await settingsFor(ctx, organizationId);
    if (!settings.transferDeliveryNotePhotoEnabled) {
      throw new ConvexError(
        "Billeder af følgesedler er ikke aktiveret for transfers",
      );
    }
    return await ctx.storage.generateUploadUrl();
  },
});

export const generateManualPhotoUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requireGoodsReceiptRegistrar(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const registerTransferReceipt = mutation({
  args: {
    transferId: v.id("transfers"),
    items: v.array(receiptItemInputValidator),
    additionalItems: v.optional(v.array(catalogReceiptItemInputValidator)),
    // Measured by the receiver, one per Produkt.
    productTemperatures: v.optional(
      v.array(
        v.object({
          productId: v.id("products"),
          temperatureCelsius: v.number(),
        }),
      ),
    ),
    comment: v.optional(v.string()),
    deliveryNoteStorageId: v.optional(v.id("_storage")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptRegistrar(ctx);
    const { organizationId, userIdentifier, userName } = auth;
    const transfer = await ctx.db.get("transfers", args.transferId);
    if (!transfer || transfer.organizationId !== organizationId) {
      throw new ConvexError("Transferen blev ikke fundet");
    }
    requireLocationAccess(auth, transfer.toLocationId);
    if (transfer.receiptStatus !== "pending" || transfer.stockApplied) {
      throw new ConvexError("Transferen er allerede modtaget");
    }
    await requireOtherFeaturesUnlocked(
      ctx,
      organizationId,
      transfer.fromLocationId,
    );
    await requireOtherFeaturesUnlocked(
      ctx,
      organizationId,
      transfer.toLocationId,
    );

    const currentItems = await ctx.db
      .query("transferItems")
      .withIndex("by_organizationId_and_transferId", (q) =>
        q.eq("organizationId", organizationId).eq("transferId", transfer._id),
      )
      .take(MAX_TRANSFER_ITEMS + 1);
    const additionalItems = args.additionalItems ?? [];
    if (
      currentItems.length > MAX_TRANSFER_ITEMS ||
      args.items.length !== currentItems.length
    ) {
      throw new ConvexError(
        "Transferen er ændret. Genindlæs varemodtagelsen og prøv igen",
      );
    }
    if (currentItems.length + additionalItems.length > MAX_TRANSFER_ITEMS) {
      throw new ConvexError("Transferen har for mange produktlinjer");
    }

    const receivedItems = await resolveTransferReceiptItems({
      ctx,
      organizationId,
      currentItems,
      items: args.items,
    });
    const resolvedAdditionalItems = await resolveCatalogReceiptItems({
      ctx,
      organizationId,
      locationId: transfer.toLocationId,
      items: additionalItems,
      existingPairKeys: new Set([
        ...currentItems.map((item) => `${item.productId}:${item.unitId}`),
        ...receivedItems.map(
          ({ item, unitId }) => `${item.productId}:${unitId}`,
        ),
      ]),
    });

    const comment = args.comment?.trim() || undefined;
    if (comment && comment.length > MAX_COMMENT_LENGTH) {
      throw new ConvexError("Kommentaren må højst være 500 tegn");
    }

    const temperatures = receiverTemperatures(
      [
        ...receivedItems.map(({ item, quantity }) => ({ ...item, quantity })),
        ...resolvedAdditionalItems,
      ],
      args.productTemperatures ?? [],
      comment,
    );

    if (args.deliveryNoteStorageId) {
      const settings = await settingsFor(ctx, organizationId);
      if (!settings.transferDeliveryNotePhotoEnabled) {
        throw new ConvexError(
          "Billeder af følgesedler er ikke aktiveret for transfers",
        );
      }
      await validateUnusedDeliveryNote(ctx, organizationId, args.deliveryNoteStorageId);
    }

    // Transfer stock moves when it is received.
    const receivedAt = Date.now();
    const movement = { kind: "transfer" as const, occurredAt: receivedAt, sourceId: transfer._id };
    for (const {
      item,
      unitId,
      unitName,
      quantity,
      factorToDefault,
      defaultQuantity,
    } of receivedItems) {
      const product = await ctx.db.get("products", item.productId);
      if (!product || product.organizationId !== organizationId) {
        throw new ConvexError("Produktet blev ikke fundet");
      }
      if (defaultQuantity !== 0) {
        await addStock(
          ctx,
          organizationId,
          transfer.fromLocationId,
          item.productId,
          -defaultQuantity,
          movement,
        );
        await addStock(
          ctx,
          organizationId,
          transfer.toLocationId,
          item.productId,
          defaultQuantity,
          movement,
        );
      }
      await ctx.db.patch("transferItems", item._id, {
        receivedQuantity: quantity,
        receivedUnitId: unitId,
        receivedUnitName: unitName,
        receivedFactorToDefault: factorToDefault,
        receivedTemperatureCelsius: temperatures.get(item.productId),
      });
    }

    // A Produkt the sender left out can still have been ordered.
    const sentProductIds = new Set(currentItems.map((item) => item.productId));
    const comparison =
      transfer.orderId && resolvedAdditionalItems.length
        ? await compareWithOrder(
            ctx,
            organizationId,
            transfer.orderId,
            resolvedAdditionalItems,
          )
        : null;
    for (const [index, item] of resolvedAdditionalItems.entries()) {
      await addStock(
        ctx,
        organizationId,
        transfer.fromLocationId,
        item.productId,
        -item.defaultQuantity,
        movement,
      );
      await addStock(
        ctx,
        organizationId,
        transfer.toLocationId,
        item.productId,
        item.defaultQuantity,
        movement,
      );
      await ctx.db.insert("transferItems", {
        organizationId,
        transferId: transfer._id,
        productId: item.productId,
        productName: item.productName,
        unitId: item.unitId,
        unitName: item.unitName,
        quantity: item.quantity,
        factorToDefault: item.factorToDefault,
        receivedQuantity: item.quantity,
        receivedUnitId: item.unitId,
        receivedUnitName: item.unitName,
        receivedFactorToDefault: item.factorToDefault,
        receivedTemperatureCelsius: temperatures.get(item.productId),
        maxTemperatureCelsius: item.maxTemperatureCelsius,
        addedAtReceipt: true,
        ...(comparison
          ? {
              orderedQuantity: sentProductIds.has(item.productId)
                ? 0
                : comparison.orderedQuantities[index],
            }
          : {}),
      });
    }

    const receiptUpdate = {
      stockApplied: true,
      receiptStatus: "registered",
      receiptRegisteredAt: receivedAt,
      receiptRegisteredBy: userIdentifier,
      receiptRegisteredByName: userName,
      receiptComment: comment,
      deliveryNoteStorageId: args.deliveryNoteStorageId,
      receivedQuantityChanged:
        resolvedAdditionalItems.length > 0 ||
        receivedItems.some(({ item, quantity, factorToDefault }) =>
          receivedDiffers({
            ...item,
            receivedQuantity: quantity,
            receivedFactorToDefault: factorToDefault,
          }),
        ),
    } satisfies Partial<Doc<"transfers">>;

    await ctx.db.insert("receiptApprovals", {
      organizationId,
      locationId: transfer.toLocationId,
      transferId: transfer._id,
      receivedAt,
      status: "pending",
    });

    if (resolvedAdditionalItems.length === 0) {
      await ctx.db.patch("transfers", transfer._id, receiptUpdate);
      return null;
    }

    const summaryTimeZone = await dashboardSummaryTimeZone(ctx, organizationId);
    const nextItems = [...currentItems, ...resolvedAdditionalItems];
    const aggregates = transferAggregates(nextItems);
    const nextTransfer = {
      ...transfer,
      ...receiptUpdate,
      ...aggregates,
      dashboardSummaryTimeZone: summaryTimeZone,
    };
    await ctx.db.patch("transfers", transfer._id, {
      ...receiptUpdate,
      ...aggregates,
      dashboardSummaryTimeZone: summaryTimeZone,
    });
    await reconcileDashboardSummary(
      ctx,
      "transfers",
      transfer,
      nextTransfer,
      summaryTimeZone,
      currentItems,
      nextItems,
    );
    return null;
  },
});

export const listCatalogPage = query({
  args: { locationId: v.id("locations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(activeProductCatalogValidator),
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptRegistrar(ctx);
    requireLocationAccess(auth, args.locationId);
    const location = await ctx.db.get("locations", args.locationId);
    if (!location || location.organizationId !== auth.organizationId) {
      throw new ConvexError("Lokationen blev ikke fundet");
    }
    return await listActiveProductPage(ctx, auth.organizationId, args.paginationOpts, location._id);
  },
});

export const getManualReceiptOptions = query({
  args: {
    locationId: v.id("locations"),
    omitCatalog: v.optional(v.boolean()),
    orderId: v.optional(v.string()),
  },
  returns: manualReceiptOptionsValidator,
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptRegistrar(ctx);
    requireLocationAccess(auth, args.locationId);
    const location = await ctx.db.get("locations", args.locationId);
    if (!location || location.organizationId !== auth.organizationId) {
      throw new ConvexError("Lokationen blev ikke fundet");
    }

    let order;
    if (args.orderId !== undefined) {
      const orderId = ctx.db.normalizeId("orders", args.orderId);
      const doc = orderId ? await ctx.db.get("orders", orderId) : null;
      if (
        doc?.organizationId === auth.organizationId &&
        doc.locationId === location._id &&
        doc.receiptStatus === "pending"
      ) {
        const lines = await ctx.db
          .query("orderLines")
          .withIndex("by_organizationId_and_orderId", (q) =>
            q
              .eq("organizationId", auth.organizationId)
              .eq("orderId", doc._id),
          )
          .take(MAX_ORDER_LINES);
        order = {
          ...pendingOrder(doc),
          lines: lines.map((line) => ({
            productId: line.productId ?? null,
            productName: line.productName,
            unitId: line.unitId ?? null,
            quantity: line.quantity,
          })),
        };
      } else {
        order = null;
      }
    }

    return {
      locationName: location.name,
      products: args.omitCatalog ? [] : await listLocationActiveProductCatalog(
        ctx,
        auth.organizationId,
        location._id,
      ),
      ...(order !== undefined ? { order } : {}),
    };
  },
});

export const createManualReceipt = mutation({
  args: {
    locationId: v.id("locations"),
    receivedAt: v.number(),
    comment: v.optional(v.string()),
    deliveryNoteStorageId: v.optional(v.id("_storage")),
    items: v.array(catalogReceiptItemInputValidator),
    orderId: v.optional(v.id("orders")),
  },
  returns: v.id("manualGoodsReceipts"),
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptRegistrar(ctx);
    const { organizationId, userIdentifier, userName } = auth;
    requireLocationAccess(auth, args.locationId);

    const location = await ctx.db.get("locations", args.locationId);
    if (!location || location.organizationId !== organizationId) {
      throw new ConvexError("Lokationen blev ikke fundet");
    }
    if (
      !Number.isFinite(args.receivedAt) ||
      args.receivedAt <= 0 ||
      args.receivedAt > Date.now() + MAX_FUTURE_SKEW_MS
    ) {
      throw new ConvexError("Modtagelsestidspunktet er ugyldigt");
    }
    if (args.items.length === 0) {
      throw new ConvexError("Tilføj mindst én produktlinje");
    }
    if (args.items.length > MAX_MANUAL_RECEIPT_ITEMS) {
      throw new ConvexError("Varemodtagelsen har for mange produktlinjer");
    }

    const comment = args.comment?.trim() || undefined;
    if (comment && comment.length > MAX_COMMENT_LENGTH) {
      throw new ConvexError("Kommentaren må højst være 500 tegn");
    }
    if (args.deliveryNoteStorageId) {
      await validateUnusedDeliveryNote(ctx, organizationId, args.deliveryNoteStorageId);
    }

    const resolvedItems = await resolveCatalogReceiptItems({
      ctx,
      organizationId,
      locationId: location._id,
      items: args.items,
    });

    const order = args.orderId
      ? await ctx.db.get("orders", args.orderId)
      : null;
    if (args.orderId) {
      if (
        order?.organizationId !== organizationId ||
        order.locationId !== location._id
      ) {
        throw new ConvexError("Bestillingen blev ikke fundet");
      }
      if (order.receiptStatus !== "pending") {
        throw new ConvexError("Bestillingen er allerede modtaget");
      }
    }

    await requireOtherFeaturesUnlocked(ctx, organizationId, location._id);

    const comparison = order
      ? await compareWithOrder(ctx, organizationId, order._id, resolvedItems)
      : null;
    const manualGoodsReceiptId = await ctx.db.insert("manualGoodsReceipts", {
      organizationId,
      locationId: location._id,
      locationName: location.name,
      receivedAt: args.receivedAt,
      registeredAt: Date.now(),
      registeredBy: userIdentifier,
      registeredByName: userName,
      comment,
      deliveryNoteStorageId: args.deliveryNoteStorageId,
      itemCount: resolvedItems.length,
      ...(order ? { orderId: order._id } : {}),
      ...(comparison ? { quantityChanged: comparison.changed } : {}),
    });
    await ctx.db.insert("receiptApprovals", {
      organizationId,
      locationId: location._id,
      manualGoodsReceiptId,
      receivedAt: args.receivedAt,
      status: "pending",
    });
    if (order) {
      await ctx.db.patch("orders", order._id, {
        receiptStatus: "registered",
        manualGoodsReceiptId,
      });
    }

    for (const [index, item] of resolvedItems.entries()) {
      await addStock(
        ctx,
        organizationId,
        location._id,
        item.productId,
        item.defaultQuantity,
        { kind: "goodsReceipt", occurredAt: args.receivedAt, sourceId: manualGoodsReceiptId },
      );
      await ctx.db.insert("manualGoodsReceiptItems", {
        organizationId,
        manualGoodsReceiptId,
        productId: item.productId,
        productName: item.productName,
        unitId: item.unitId,
        unitName: item.unitName,
        quantity: item.quantity,
        factorToDefault: item.factorToDefault,
        defaultQuantity: item.defaultQuantity,
        ...(comparison
          ? { orderedQuantity: comparison.orderedQuantities[index] }
          : {}),
      });
    }

    await recordAudit(ctx, auth, {
      action: "goodsReceipts.manualCreated",
      entityTable: "manualGoodsReceipts",
      entityId: manualGoodsReceiptId,
      summary: order
        ? `Varemodtagelse af bestilling registreret på ${location.name}`
        : `Manuel varemodtagelse registreret på ${location.name}`,
      locationId: location._id,
    });

    return manualGoodsReceiptId;
  },
});

export const getSettings = query({
  args: {},
  returns: settingsValidator,
  handler: async (ctx) => {
    const { organizationId } = await requireGoodsReceiptSettings(ctx);
    return await settingsFor(ctx, organizationId);
  },
});

export const setSettings = mutation({
  // transferReceiptRequired is ignored; kept for clients from before receipts were always required.
  args: {
    ...settingsValidator.fields,
    transferReceiptRequired: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireGoodsReceiptSettings(ctx);
    const current = await ctx.db
      .query("goodsReceiptSettings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();
    const next = {
      transferDeliveryNotePhotoEnabled: args.transferDeliveryNotePhotoEnabled,
      updatedAt: Date.now(),
    };
    if (current) {
      await ctx.db.patch("goodsReceiptSettings", current._id, next);
    } else {
      await ctx.db.insert("goodsReceiptSettings", {
        organizationId,
        ...next,
      });
    }
    return null;
  },
});
