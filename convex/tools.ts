import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { category, condition } from "./schema";
import { displayName, requireUser } from "./lib/auth";
import { activeLoans, availabilityOf } from "./lib/availability";
import { enqueueLoanEvent } from "./lib/automation";

const NAME_MAX = 80;
const DESCRIPTION_MAX = 500;

function cleanFields(input: { name: string; description: string }) {
  const name = input.name.replace(/\s+/g, " ").trim();
  const description = input.description.trim();
  if (!name) throw new ConvexError("Give the tool a name.");
  if (name.length > NAME_MAX) throw new ConvexError(`Name must be ${NAME_MAX} characters or fewer.`);
  if (description.length > DESCRIPTION_MAX)
    throw new ConvexError(`Description must be ${DESCRIPTION_MAX} characters or fewer.`);
  return { name, description };
}

/**
 * Public, unauthenticated list for the landing page.
 * Returns ONLY name and category: no owner, description, condition or ids.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(200);
    return tools.filter((t) => !t.removedAt).map((t) => ({ name: t.name, category: t.category }));
  },
});

/** Signed-in browse view: every active tool with availability, optionally filtered by category. */
export const list = query({
  args: { category: v.optional(category) },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const tools = args.category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", args.category!)).collect()
      : await ctx.db.query("tools").order("desc").collect();
    const active = tools.filter((t) => !t.removedAt);
    return await Promise.all(
      active.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          ownerName: owner ? displayName(owner) : "Neighbour",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: t.ownerId === me._id,
          availability: await availabilityOf(ctx, t._id),
        };
      }),
    );
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).collect();
    return await Promise.all(
      tools
        .filter((t) => !t.removedAt)
        .map(async (t) => {
          const pending = await ctx.db
            .query("loans")
            .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "pending"))
            .collect();
          return {
            _id: t._id,
            name: t.name,
            category: t.category,
            condition: t.condition,
            description: t.description,
            pendingRequests: pending.length,
            availability: await availabilityOf(ctx, t._id),
          };
        }),
    );
  },
});

export const create = mutation({
  args: { name: v.string(), category, condition, description: v.string() },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const fields = cleanFields(args);
    return await ctx.db.insert("tools", { ownerId: me._id, category: args.category, condition: args.condition, ...fields });
  },
});

/** Loads a tool and checks the caller owns it. Users may only edit or delete their own listings. */
async function requireOwnTool(ctx: MutationCtx, toolId: Doc<"tools">["_id"]) {
  const me = await requireUser(ctx);
  const tool = await ctx.db.get(toolId);
  if (!tool || tool.removedAt) throw new ConvexError("Tool not found.");
  if (tool.ownerId !== me._id) throw new ConvexError("You can only change your own listings.");
  return tool;
}

export const update = mutation({
  args: { toolId: v.id("tools"), name: v.string(), category, condition, description: v.string() },
  handler: async (ctx, args) => {
    await requireOwnTool(ctx, args.toolId);
    const fields = cleanFields(args);
    await ctx.db.patch(args.toolId, { category: args.category, condition: args.condition, ...fields });
  },
});

/** Soft-deletes a listing and declines its open requests. */
export async function removeTool(ctx: MutationCtx, tool: Doc<"tools">, by: "owner" | "admin") {
  await ctx.db.patch(tool._id, { removedAt: Date.now(), removedBy: by });
  const pending = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
    .collect();
  for (const loan of pending) {
    await ctx.db.patch(loan._id, { status: "declined", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, { ...loan, status: "declined" }, "declined");
  }
}

export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const tool = await requireOwnTool(ctx, toolId);
    if ((await activeLoans(ctx, toolId)).length > 0)
      throw new ConvexError("This tool has an approved loan. Mark it returned before deleting.");
    await removeTool(ctx, tool, "owner");
  },
});
