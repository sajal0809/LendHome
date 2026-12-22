import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { displayName } from "./auth";

export type LoanEvent = "requested" | "cancelled" | "approved" | "declined" | "returned";

/**
 * Queues a signed webhook to n8n for a loan status change.
 *
 * Data minimisation: the payload carries only what the notification needs:
 * who to notify (first name + email of exactly one person), the tool's name,
 * the dates and the event. No descriptions, no other user's email.
 * The eventId is deterministic (loan + status), so a retried delivery is
 * recognisable as the same event by n8n and by the write-back endpoint.
 */
export async function enqueueLoanEvent(ctx: MutationCtx, loan: Doc<"loans">, event: LoanEvent) {
  const eventId = `${loan._id}:${event}`;
  const existing = await ctx.db
    .query("webhookDeliveries")
    .withIndex("by_event", (q) => q.eq("eventId", eventId))
    .unique();
  if (existing) return; // already queued: never send the same event twice

  const tool = await ctx.db.get(loan.toolId);
  const notifyOwner = event === "requested" || event === "cancelled";
  const recipient = await ctx.db.get(notifyOwner ? loan.ownerId : loan.borrowerId);
  const counterpart = await ctx.db.get(notifyOwner ? loan.borrowerId : loan.ownerId);
  if (!tool || !recipient || !counterpart) return;

  const payload = JSON.stringify({
    eventId,
    event,
    loanId: loan._id,
    recipient: { name: displayName(recipient), email: recipient.email ?? null, role: notifyOwner ? "lender" : "borrower" },
    counterpartName: displayName(counterpart),
    toolName: tool.name,
    startDate: loan.startDate,
    endDate: loan.endDate,
    occurredAt: new Date().toISOString(),
  });
  const deliveryId = await ctx.db.insert("webhookDeliveries", {
    eventId,
    loanId: loan._id,
    payload,
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, { deliveryId });
}

/** Insert an automation event exactly once per idempotency key. Returns false if it already existed. */
export async function recordEventOnce(
  ctx: MutationCtx,
  e: {
    idempotencyKey: string;
    loanId?: Id<"loans">;
    kind: Doc<"automationEvents">["kind"];
    status: Doc<"automationEvents">["status"];
    detail: string;
  },
): Promise<boolean> {
  const dup = await ctx.db
    .query("automationEvents")
    .withIndex("by_key", (q) => q.eq("idempotencyKey", e.idempotencyKey))
    .first();
  if (dup) return false;
  await ctx.db.insert("automationEvents", { ...e, createdAt: Date.now() });
  return true;
}

/** Latest automation activity for a loan (bonus: "Reminder sent 2 days ago"). */
export async function loanActivity(ctx: QueryCtx, loanId: Id<"loans">, limit = 3) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(limit);
  return events.map((e) => ({ kind: e.kind, status: e.status, detail: e.detail, at: e.createdAt }));
}
