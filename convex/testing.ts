import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

// Internal-only helpers for scripts/live-check.mjs. Not callable from browsers.
// They only ever touch accounts with @lendloop.test emails.
const TEST_DOMAIN = "@lendloop.test";

export const deliveries = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("webhookDeliveries").order("desc").take(20);
    return rows.map((d) => ({ eventId: d.eventId, status: d.status, attempts: d.attempts, payload: d.payload }));
  },
});

export const resetTestData = internalMutation({
  args: {},
  handler: async (ctx) => {
    const users = (await ctx.db.query("users").collect()).filter((u) => u.email?.endsWith(TEST_DOMAIN));
    const ids = new Set(users.map((u) => u._id));
    let removed = 0;
    for (const loan of await ctx.db.query("loans").collect()) {
      if (!ids.has(loan.ownerId) && !ids.has(loan.borrowerId)) continue;
      for (const e of await ctx.db.query("automationEvents").withIndex("by_loan", (q) => q.eq("loanId", loan._id)).collect()) await ctx.db.delete(e._id);
      for (const d of await ctx.db.query("webhookDeliveries").collect()) if (d.loanId === loan._id) await ctx.db.delete(d._id);
      await ctx.db.delete(loan._id);
      removed++;
    }
    for (const tool of await ctx.db.query("tools").collect()) if (ids.has(tool.ownerId)) { await ctx.db.delete(tool._id); removed++; }
    for (const u of users) { await ctx.db.delete(u._id); removed++; }
    return { removed };
  },
});

/** Moves a TEST loan's dates into the past so the overdue workflow picks it up. */
export const makeOverdue = internalMutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await ctx.db.get(loanId);
    const borrower = loan && (await ctx.db.get(loan.borrowerId));
    if (!loan || !borrower?.email?.endsWith(TEST_DOMAIN)) throw new Error("Only test loans can be changed.");
    const d = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    await ctx.db.patch(loanId, { startDate: d(5), endDate: d(2) });
  },
});

/** Automation events recorded for a loan (notifications, reminders). */
export const eventsFor = internalQuery({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) =>
    (await ctx.db.query("automationEvents").withIndex("by_loan", (q) => q.eq("loanId", loanId)).collect()).map((e) => ({ kind: e.kind, status: e.status, detail: e.detail })),
});
