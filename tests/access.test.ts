import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { NOW, seed, setup } from "./setup";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("ADMIN_EMAILS", "admin@example.com");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("public page", () => {
  test("shows only name and category, nothing about the owner", async () => {
    const s = setup();
    await seed(s);
    const list = await s.t.query(api.tools.listPublic, {});
    expect(list).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
  });

  test("signed-out callers can't use protected functions", async () => {
    const s = setup();
    await seed(s);
    await expect(s.t.query(api.tools.list, {})).rejects.toThrow(/sign in/);
    await expect(
      s.t.mutation(api.tools.create, { name: "x", category: "garden", condition: "good", description: "" }),
    ).rejects.toThrow(/sign in/);
  });
});

describe("users and listings", () => {
  test("users can only edit or delete their own listings", async () => {
    const s = setup();
    const { bob, drill } = await seed(s);
    const edit = { toolId: drill, name: "Mine now", category: "power_tools" as const, condition: "good" as const, description: "" };
    await expect(bob.as.mutation(api.tools.update, edit)).rejects.toThrow(/own listings/);
    await expect(bob.as.mutation(api.tools.remove, { toolId: drill })).rejects.toThrow(/own listings/);
  });

  test("validates listing fields", async () => {
    const s = setup();
    const { alice } = await seed(s);
    await expect(
      alice.as.mutation(api.tools.create, { name: "   ", category: "garden", condition: "good", description: "" }),
    ).rejects.toThrow(/name/);
    await expect(
      alice.as.mutation(api.tools.create, { name: "Rake", category: "garden", condition: "good", description: "x".repeat(501) }),
    ).rejects.toThrow(/500/);
  });

  test("browse filters by category and reports availability", async () => {
    const s = setup();
    const { alice, bob } = await seed(s);
    await alice.as.mutation(api.tools.create, { name: "Tent", category: "camping", condition: "fair", description: "" });
    const camping = await bob.as.query(api.tools.list, { category: "camping" });
    expect(camping.map((t) => t.name)).toEqual(["Tent"]);
    expect(camping[0]).toMatchObject({ ownerName: "Alice", isMine: false, availability: { status: "available" } });
    expect(camping[0]).not.toHaveProperty("ownerEmail");
  });
});

describe("admin role", () => {
  test("only admins can see all loans, remove any listing and mark trusted lenders", async () => {
    const s = setup();
    const { alice, bob, drill } = await seed(s);
    await expect(bob.as.query(api.admin.allLoans, {})).rejects.toThrow(/Admins only/);
    await expect(bob.as.mutation(api.admin.removeListing, { toolId: drill })).rejects.toThrow(/Admins only/);
    await expect(bob.as.mutation(api.admin.setTrustedLender, { userId: alice.id, trusted: true })).rejects.toThrow(/Admins only/);

    const admin = await s.user("Ada Admin", "admin@example.com");
    expect(await admin.as.query(api.users.me, {})).toMatchObject({ role: "admin" });
    await admin.as.mutation(api.admin.setTrustedLender, { userId: alice.id, trusted: true });
    expect((await bob.as.query(api.tools.list, {}))[0].ownerTrusted).toBe(true);
    await admin.as.mutation(api.admin.removeListing, { toolId: drill });
    expect(await s.t.query(api.tools.listPublic, {})).toEqual([]);
  });

  test("a user cannot make themselves admin by re-syncing", async () => {
    const s = setup();
    const { bob } = await seed(s);
    await bob.as.mutation(api.users.store, {});
    expect(await bob.as.query(api.users.me, {})).toMatchObject({ role: "user" });
  });
});
