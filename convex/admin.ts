import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { describeLoan } from "./loans";
import { removeTool } from "./tools";

/** Admin: every loan in the system, newest first. */
export const allLoans = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(500);
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});

/** Admin: users, for granting the Trusted Lender badge. */
export const users = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").collect();
    return users.map((u) => ({ _id: u._id, name: u.name, email: u.email, role: u.role, trustedLender: u.trustedLender }));
  },
});

/** Admin: recent automation failures, so failed runs are never silent. */
export const automationFailures = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const kinds = ["delivery_failed", "workflow_error"] as const;
    const rows = (
      await Promise.all(kinds.map((k) => ctx.db.query("automationEvents").withIndex("by_kind", (q) => q.eq("kind", k)).order("desc").take(20)))
    ).flat();
    return rows.sort((a, b) => b.createdAt - a.createdAt).map((e) => ({ _id: e._id, kind: e.kind, detail: e.detail, at: e.createdAt }));
  },
});

/** Admin: remove any listing. */
export const removeListing = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    await requireAdmin(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt) throw new ConvexError("Tool not found.");
    await removeTool(ctx, tool, "admin");
  },
});

/** Admin: mark or unmark a lender as Trusted Lender. */
export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(userId))) throw new ConvexError("User not found.");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});
