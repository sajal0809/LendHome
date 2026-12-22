import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { signPayload } from "./lib/hmac";
import { recordEventOnce } from "./lib/automation";

export const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 10_000;

/** Exponential backoff between attempts: 10s, 30s, 90s, 270s. */
export function backoffMs(attempt: number) {
  return 10_000 * 3 ** (attempt - 1);
}

export const getDelivery = internalQuery({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: (ctx, { deliveryId }) => ctx.db.get(deliveryId),
});

export const recordAttempt = internalMutation({
  args: {
    deliveryId: v.id("webhookDeliveries"),
    outcome: v.union(v.literal("delivered"), v.literal("failed"), v.literal("skipped")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { deliveryId, outcome, error }) => {
    const d = await ctx.db.get(deliveryId);
    if (!d || d.status !== "pending") return;
    const attempts = d.attempts + 1;
    if (outcome === "delivered" || outcome === "skipped") {
      await ctx.db.patch(deliveryId, { status: outcome, attempts, lastError: error });
      return;
    }
    if (attempts < MAX_ATTEMPTS) {
      await ctx.db.patch(deliveryId, { attempts, lastError: error });
      await ctx.scheduler.runAfter(backoffMs(attempts), internal.notifications.deliver, { deliveryId });
      return;
    }
    // Out of retries: mark failed and surface it to admins rather than failing silently.
    await ctx.db.patch(deliveryId, { status: "failed", attempts, lastError: error });
    await recordEventOnce(ctx, {
      idempotencyKey: `delivery_failed:${d.eventId}`,
      loanId: d.loanId,
      kind: "delivery_failed",
      status: "failed",
      detail: `Couldn't reach n8n after ${attempts} attempts (${error ?? "unknown error"}).`,
    });
  },
});

/** Sends one queued event to the n8n webhook, signed with HMAC-SHA256. Retries via recordAttempt. */
export const deliver = internalAction({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const d = await ctx.runQuery(internal.notifications.getDelivery, { deliveryId });
    if (!d || d.status !== "pending") return;

    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;
    if (!url || !secret) {
      // Lets the app run without n8n (e.g. local UI work); recorded so it's visible, not silent.
      await ctx.runMutation(internal.notifications.recordAttempt, {
        deliveryId,
        outcome: "skipped",
        error: "N8N_REQUEST_WEBHOOK_URL or CONVEX_TO_N8N_SECRET not set",
      });
      return;
    }

    const { timestamp, signature } = await signPayload(secret, d.payload);
    let outcome: "delivered" | "failed" = "failed";
    let error: string | undefined;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-LendLoop-Timestamp": timestamp,
          "X-LendLoop-Signature": signature,
          "X-LendLoop-Event-Id": d.eventId,
        },
        body: d.payload,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) outcome = "delivered";
      else error = `HTTP ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    await ctx.runMutation(internal.notifications.recordAttempt, { deliveryId, outcome, error });
  },
});
