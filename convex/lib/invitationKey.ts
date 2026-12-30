import { env } from "../_generated/server";

const encoder = new TextEncoder();

async function hmacKey() {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set");
  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

const message = (invitationId: string) => encoder.encode(`family-invitation:${invitationId}`);

/**
 * Only the invitation e-mail holds this key, so it proves who received the mail. The id alone
 * does not, because administrators can list the ids of the invitations they send.
 */
export async function signInvitation(invitationId: string) {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(), message(invitationId));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function isInvitationKey(invitationId: string, key: string) {
  if (!/^[0-9a-f]{64}$/.test(key)) return false;
  const signature = Uint8Array.from(key.match(/../g)!, (byte) => parseInt(byte, 16));
  return await crypto.subtle.verify("HMAC", await hmacKey(), signature, message(invitationId));
}
