import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { displayName } from "./lib/auth";
import { daysBetween, todayUTC } from "./lib/dates";
import { recordEventOnce } from "./lib/automation";

/**
 * Loans past their due date and not returned, minus those already reminded today.
 * Excluding already-reminded loans makes a re-run of the daily workflow safe:
 * it can't send the same borrower a second reminder on the same day.
 */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const today = todayUTC();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .collect();
    const out = [];
    for (const loan of loans) {
      const reminderKey = `reminder:${loan._id}:${today}`;
      const done = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", reminderKey))
        .first();
      if (done?.status === "sent") continue;
      const borrower = await ctx.db.get(loan.borrowerId);
      const tool = await ctx.db.get(loan.toolId);
      if (!borrower?.email || !tool) continue;
      // Data minimisation: only what a reminder needs.
      out.push({
        loanId: loan._id,
        reminderKey,
        borrowerName: displayName(borrower),
        borrowerEmail: borrower.email,
        toolName: tool.name,
        dueDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
      });
    }
    return { asOf: today, loans: out };
  },
});

/** Idempotent write-back from the overdue workflow. A retried call with the same key is a no-op. */
export const recordReminder = internalMutation({
  args: { reminderKey: v.string(), loanId: v.id("loans"), status: v.union(v.literal("sent"), v.literal("failed")), channel: v.string() },
  handler: async (ctx, a) => {
    if (!(await ctx.db.get(a.loanId))) return { recorded: false, reason: "unknown loan" };
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", a.reminderKey))
      .first();
    // A failed attempt may later succeed on retry: upgrade it, but never duplicate.
    if (existing) {
      if (existing.status === "failed" && a.status === "sent") {
        await ctx.db.patch(existing._id, { status: "sent", detail: `Overdue reminder sent (${a.channel})`, createdAt: Date.now() });
        return { recorded: true };
      }
      return { recorded: false, reason: "duplicate" };
    }
    await recordEventOnce(ctx, {
      idempotencyKey: a.reminderKey,
      loanId: a.loanId,
      kind: "reminder",
      status: a.status,
      detail: a.status === "sent" ? `Overdue reminder sent (${a.channel})` : `Overdue reminder failed (${a.channel})`,
    });
    return { recorded: true };
  },
});

/** Idempotent write-back from the request-notification workflow. */
export const recordNotification = internalMutation({
  args: { eventId: v.string(), loanId: v.id("loans"), status: v.union(v.literal("sent"), v.literal("failed")), channel: v.string() },
  handler: async (ctx, a) => {
    if (!(await ctx.db.get(a.loanId))) return { recorded: false, reason: "unknown loan" };
    const [, event] = a.eventId.split(":");
    const who = event === "requested" || event === "cancelled" ? "Lender" : "Borrower";
    const recorded = await recordEventOnce(ctx, {
      idempotencyKey: `notification:${a.eventId}`,
      loanId: a.loanId,
      kind: "notification",
      status: a.status,
      detail: a.status === "sent" ? `${who} notified: ${event} (${a.channel})` : `Notifying ${who.toLowerCase()} failed (${a.channel})`,
    });
    return { recorded, reason: recorded ? undefined : "duplicate" };
  },
});

/** From the n8n error workflow: a failed execution becomes visible to admins. */
export const recordWorkflowError = internalMutation({
  args: { executionId: v.string(), workflow: v.string(), node: v.string(), message: v.string() },
  handler: async (ctx, a) => {
    const recorded = await recordEventOnce(ctx, {
      idempotencyKey: `workflow_error:${a.executionId}`,
      kind: "workflow_error",
      status: "failed",
      detail: `n8n "${a.workflow}" failed at "${a.node}": ${a.message}`.slice(0, 500),
    });
    return { recorded };
  },
});
