import { ConvexError } from "convex/values";
import { env } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

const encoder = new TextEncoder();
const VERSION = "m1";

function encode(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

function decode(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

// The key kept its value when it was renamed, so older data can still be read.
const dataKey = () => env.FAMILY_DATA_KEY ?? env.MIND_DATA_KEY;

export function hasDataKey() {
  return (dataKey() ?? "").length >= 32;
}

// The key lives in the deployment's environment, not in the database, so a database copy
// alone cannot be read. Each organization gets its own derived key.
async function organizationKey(organizationId: string) {
  const secret = dataKey();
  if (!secret || secret.length < 32) {
    throw new ConvexError(
      "Kryptering af medarbejderdata er ikke sat op. Kontakt systemets ejer",
    );
  }
  const master = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      // From before the rename. Changing it makes stored data unreadable.
      salt: encoder.encode("mind-records"),
      info: encoder.encode(organizationId),
    },
    master,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

type RecordRef = {
  organizationId: string;
  // The old table is only read by rename.ts.
  employeeId: Id<"familyEmployees"> | Id<"mindEmployees">;
  group: "payroll" | "contact";
};

// Ties the ciphertext to its row, so it cannot be moved to another person.
function binding(ref: RecordRef) {
  return encoder.encode(`${ref.organizationId}:${ref.employeeId}:${ref.group}`);
}

export async function encryptRecord(ref: RecordRef, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: binding(ref) },
    await organizationKey(ref.organizationId),
    encoder.encode(JSON.stringify(value)),
  );
  return `${VERSION}.${encode(iv)}.${encode(new Uint8Array(ciphertext))}`;
}

export async function decryptRecord(ref: RecordRef, payload: string): Promise<unknown> {
  const [version, iv, ciphertext] = payload.split(".");
  if (version !== VERSION || !iv || !ciphertext) {
    throw new ConvexError("Oplysningerne kunne ikke læses");
  }
  const plaintext = await crypto.subtle
    .decrypt(
      { name: "AES-GCM", iv: decode(iv), additionalData: binding(ref) },
      await organizationKey(ref.organizationId),
      decode(ciphertext),
    )
    .catch(() => {
      throw new ConvexError("Oplysningerne kunne ikke læses");
    });
  return JSON.parse(new TextDecoder().decode(plaintext));
}
