import { v, type VString } from "convex/values";

export const countSalesSourceValidator = v.union(
  v.literal("onlinePos"),
  v.literal("wolt"),
  v.literal("combined"),
);

export const salesSourceValidator = v.union(
  v.literal("onlinePos"),
  v.literal("onlinePosStore"),
  v.literal("onlinePosOnline"),
  v.literal("wolt"),
  v.literal("combined"),
  // One OnlinePOS payment type; resolveBuiltinSalesSource rejects other strings.
  v.string() as VString<`onlinePos:${string}`>,
);
