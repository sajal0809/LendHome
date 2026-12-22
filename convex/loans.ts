import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { displayName, requireUser } from "./lib/auth";
import { overlaps, todayUTC, validateRange } from "./lib/dates";
import { activeLoans } from "./lib/availability";
import { enqueueLoanEvent, loanActivity } from "./lib/automation";

/** Borrow request for a date range. Anyone signed in, but never for their own tool. */
export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt) throw new ConvexError("Tool not found.");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool.");
    validateRange(startDate, endDate);

    for (const loan of await activeLoans(ctx, toolId))
      if (overlaps(startDate, endDate, loan.startDate, loan.endDate))
        throw new ConvexError("The tool is already lent out for some of those dates.");

    const mine = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .collect();
    if (mine.some((l) => l.toolId === toolId && l.status === "pending"))
      throw new ConvexError("You already have a pending request for this tool.");

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "pending",
    });
    await enqueueLoanEvent(ctx, (await ctx.db.get(loanId))!, "requested");
    return loanId;
  },
});

type Actor = "owner" | "borrower";

/** Loads a loan and checks the caller is the given party. Users act only on their own tools' or own requests. */
async function requireParty(ctx: MutationCtx, loanId: Id<"loans">, actor: Actor) {
  const me = await requireUser(ctx);
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError("Request not found.");
  const allowed = actor === "owner" ? loan.ownerId === me._id : loan.borrowerId === me._id;
  if (!allowed) throw new ConvexError("You can't act on this request.");
  return loan;
}

function requireStatus(loan: Doc<"loans">, expected: Doc<"loans">["status"]) {
  if (loan.status !== expected) throw new ConvexError(`This request is already ${loan.status}.`);
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireParty(ctx, loanId, "owner");
    requireStatus(loan, "pending");
    const tool = await ctx.db.get(loan.toolId);
    if (!tool || tool.removedAt) throw new ConvexError("This tool is no longer listed.");
    for (const other of await activeLoans(ctx, loan.toolId))
      if (overlaps(loan.startDate, loan.endDate, other.startDate, other.endDate))
        throw new ConvexError("Those dates clash with a loan you already approved.");

    await ctx.db.patch(loanId, { status: "approved", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, { ...loan, status: "approved" }, "approved");

    // Competing requests for overlapping dates can no longer be granted: decline them.
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "pending"))
      .collect();
    for (const p of pending)
      if (p._id !== loanId && overlaps(loan.startDate, loan.endDate, p.startDate, p.endDate)) {
        await ctx.db.patch(p._id, { status: "declined", decidedAt: Date.now() });
        await enqueueLoanEvent(ctx, { ...p, status: "declined" }, "declined");
      }
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireParty(ctx, loanId, "owner");
    requireStatus(loan, "pending");
    await ctx.db.patch(loanId, { status: "declined", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, { ...loan, status: "declined" }, "declined");
  },
});

/** The lender confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireParty(ctx, loanId, "owner");
    requireStatus(loan, "approved");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await enqueueLoanEvent(ctx, { ...loan, status: "returned" }, "returned");
  },
});

/** The borrower withdraws a request that hasn't been decided yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireParty(ctx, loanId, "borrower");
    requireStatus(loan, "pending");
    await ctx.db.patch(loanId, { status: "cancelled", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, { ...loan, status: "cancelled" }, "cancelled");
  },
});

/** Shapes a loan for the UI, showing the other party's first name only. */
export async function describeLoan(ctx: QueryCtx, loan: Doc<"loans">) {
  const tool = await ctx.db.get(loan.toolId);
  const owner = await ctx.db.get(loan.ownerId);
  const borrower = await ctx.db.get(loan.borrowerId);
  return {
    _id: loan._id,
    _creationTime: loan._creationTime,
    toolName: tool?.name ?? "Removed tool",
    toolRemoved: !tool || !!tool.removedAt,
    ownerName: owner ? displayName(owner) : "Neighbour",
    ownerTrusted: owner?.trustedLender ?? false,
    borrowerName: borrower ? displayName(borrower) : "Neighbour",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.endDate < todayUTC(),
    activity: await loanActivity(ctx, loan._id),
  };
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});
