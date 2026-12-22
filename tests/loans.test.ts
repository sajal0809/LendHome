import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { NOW, seed, setup } from "./setup";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("borrow requests", () => {
  test("validates the date range and blocks borrowing your own tool", async () => {
    const s = setup();
    const { alice, bob, drill } = await seed(s);
    await expect(alice.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-11", endDate: "2026-03-12" })).rejects.toThrow(/own tool/);
    await expect(bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-09", endDate: "2026-03-12" })).rejects.toThrow(/past/);
    await expect(bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-12", endDate: "2026-03-11" })).rejects.toThrow(/on or after/);
    await expect(bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-11", endDate: "2026-05-01" })).rejects.toThrow(/30 days/);
    await expect(bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-02-30", endDate: "2026-03-01" })).rejects.toThrow(/valid/);
  });

  test("full lifecycle: request, approve, return, with the right views for each party", async () => {
    const s = setup();
    const { alice, bob, drill } = await seed(s);
    const loanId = await bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-10", endDate: "2026-03-12" });

    expect((await alice.as.query(api.loans.incoming, {}))[0]).toMatchObject({ status: "pending", borrowerName: "Bob" });
    expect((await bob.as.query(api.loans.myRequests, {}))[0]).toMatchObject({ status: "pending", ownerName: "Alice" });
    expect(await bob.as.query(api.loans.incoming, {})).toEqual([]);

    await expect(bob.as.mutation(api.loans.approve, { loanId })).rejects.toThrow(/can't act/);
    await alice.as.mutation(api.loans.approve, { loanId });
    expect((await bob.as.query(api.tools.list, {}))[0].availability).toMatchObject({ status: "on_loan", until: "2026-03-12" });
    await expect(alice.as.mutation(api.tools.remove, { toolId: drill })).rejects.toThrow(/approved loan/);

    await expect(bob.as.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/can't act/);
    await alice.as.mutation(api.loans.markReturned, { loanId });
    expect((await bob.as.query(api.tools.list, {}))[0].availability.status).toBe("available");
    await expect(alice.as.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/already returned/);
  });

  test("approving declines overlapping requests; overlapping requests are rejected afterwards", async () => {
    const s = setup();
    const { alice, bob, carol, drill } = await seed(s);
    const a = await bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-11", endDate: "2026-03-13" });
    const b = await carol.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-13", endDate: "2026-03-14" });
    const c = await carol.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-20", endDate: "2026-03-21" }).catch((e) => e);
    expect(String(c)).toMatch(/pending request/); // one pending request per tool per borrower

    await alice.as.mutation(api.loans.approve, { loanId: a });
    const carolReqs = await carol.as.query(api.loans.myRequests, {});
    expect(carolReqs.find((r) => r._id === b)?.status).toBe("declined");
    await expect(carol.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-12", endDate: "2026-03-12" })).rejects.toThrow(/already lent/);
    await carol.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-14", endDate: "2026-03-15" }); // no overlap: fine
    expect((await bob.as.query(api.tools.list, {}))[0].availability).toMatchObject({ status: "reserved", from: "2026-03-11" });
  });

  test("decline and cancel are limited to the right party and status", async () => {
    const s = setup();
    const { alice, bob, carol, drill } = await seed(s);
    const loanId = await bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-11", endDate: "2026-03-12" });
    await expect(carol.as.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/can't act/);
    await expect(carol.as.mutation(api.loans.decline, { loanId })).rejects.toThrow(/can't act/);
    await bob.as.mutation(api.loans.cancel, { loanId });
    await expect(alice.as.mutation(api.loans.approve, { loanId })).rejects.toThrow(/already cancelled/);
  });
});
