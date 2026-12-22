import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

/** Validates an untrusted string as a loans id. */
export const normalizeLoanId = internalQuery({
  args: { id: v.string() },
  handler: (ctx, { id }) => ctx.db.normalizeId("loans", id),
});
