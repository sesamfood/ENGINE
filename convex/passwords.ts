"use node";

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";

// Better Auth's own scrypt parameters and `salt:key` format, so existing hashes
// keep working. Its JavaScript version takes about 15 s in the Convex runtime.
const KEY_LENGTH = 64;
const OPTIONS = { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 };

function deriveKey(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, OPTIONS, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export const hash = internalAction({
  args: { password: v.string() },
  returns: v.string(),
  handler: async (_ctx, args) => {
    const salt = randomBytes(16).toString("hex");
    return `${salt}:${(await deriveKey(args.password, salt)).toString("hex")}`;
  },
});

export const verify = internalAction({
  args: { password: v.string(), hash: v.string() },
  returns: v.boolean(),
  handler: async (_ctx, args) => {
    const [salt, key] = args.hash.split(":");
    if (!salt || !key) throw new Error("Invalid password hash");
    const expected = Buffer.from(key, "hex");
    const actual = await deriveKey(args.password, salt);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  },
});
