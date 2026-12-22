import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { todayUTC } from "./dates";

export type Availability = "available" | "reserved" | "on_loan";

/** Approved, not-yet-returned loans for a tool. */
export async function activeLoans(ctx: QueryCtx, toolId: Id<"tools">): Promise<Doc<"loans">[]> {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
}

export async function availabilityOf(ctx: QueryCtx, toolId: Id<"tools">, now = Date.now()) {
  const today = todayUTC(now);
  const loans = await activeLoans(ctx, toolId);
  // On loan: the loan has started and hasn't been marked returned (including overdue).
  const current = loans.find((l) => l.startDate <= today);
  if (current) return { status: "on_loan" as Availability, until: current.endDate };
  const next = loans.sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  if (next) return { status: "reserved" as Availability, from: next.startDate };
  return { status: "available" as Availability };
}
