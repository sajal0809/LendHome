// HMAC-SHA256 request signing shared by both directions of the n8n integration.
//
// Signature = hex(HMAC_SHA256(secret, `${timestamp}.${rawBody}`)), sent as
//   X-LendLoop-Timestamp: <unix seconds>
//   X-LendLoop-Signature: <hex>
// The timestamp is part of the signed message and must be within MAX_SKEW_SECONDS,
// which limits replay of captured requests.

export const MAX_SKEW_SECONDS = 300;
const encoder = new TextEncoder();

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signPayload(secret: string, rawBody: string, nowMs = Date.now()) {
  const timestamp = Math.floor(nowMs / 1000).toString();
  return { timestamp, signature: await hmacHex(secret, `${timestamp}.${rawBody}`) };
}

/** Constant-time string comparison, so response timing doesn't leak how much of a signature matched. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifySignature(
  secret: string | undefined,
  timestamp: string | null,
  signature: string | null,
  rawBody: string,
  nowMs = Date.now(),
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!secret) return { ok: false, reason: "server secret not configured" };
  if (!timestamp || !signature) return { ok: false, reason: "missing signature headers" };
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > MAX_SKEW_SECONDS)
    return { ok: false, reason: "stale or invalid timestamp" };
  const expected = await hmacHex(secret, `${timestamp}.${rawBody}`);
  return safeEqual(expected, signature.toLowerCase()) ? { ok: true } : { ok: false, reason: "bad signature" };
}
