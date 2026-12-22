import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { currentUser } from "./lib/auth";

function adminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Called by the client right after Clerk sign-in. Creates or refreshes the
 * user's row from the verified JWT identity (never from client-supplied data).
 * Emails listed in the ADMIN_EMAILS Convex env var are promoted to admin.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not signed in.");
    const email = identity.email?.toLowerCase();
    const name =
      identity.name || [identity.givenName, identity.familyName].filter(Boolean).join(" ") || email?.split("@")[0] || "Neighbour";
    const isAdmin = !!email && identity.emailVerified !== false && adminEmails().has(email);

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      const patch: Partial<typeof existing> = {};
      if (existing.name !== name) patch.name = name;
      if (existing.email !== email) patch.email = email;
      if (isAdmin && existing.role !== "admin") patch.role = "admin";
      if (Object.keys(patch).length) await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: isAdmin ? "admin" : "user",
      trustedLender: false,
    });
  },
});

/** What the UI needs to know about the current user. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

/** Ops-only: `npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'`. Not callable from clients. */
export const setRole = internalMutation({
  args: { email: v.string(), role: v.union(v.literal("admin"), v.literal("user")) },
  handler: async (ctx, { email, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email.toLowerCase()))
      .unique();
    if (!user) throw new Error(`No user with email ${email}. They need to sign in once first.`);
    await ctx.db.patch(user._id, { role });
    return { ok: true, userId: user._id, role };
  },
});
