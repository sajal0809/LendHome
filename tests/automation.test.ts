import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { hmacHex, signPayload, verifySignature } from "../convex/lib/hmac";
import { MAX_ATTEMPTS } from "../convex/notifications";
import { NOW, seed, setup } from "./setup";

const OUT = "out-secret-for-tests";
const IN = "in-secret-for-tests";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("CONVEX_TO_N8N_SECRET", OUT);
  vi.stubEnv("N8N_TO_CONVEX_SECRET", IN);
  vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook/lendloop-request-event");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function signedInit(body: string, secret = IN, nowMs = Date.now()): Promise<RequestInit> {
  const { timestamp, signature } = await signPayload(secret, body, nowMs);
  return { headers: { "X-LendLoop-Timestamp": timestamp, "X-LendLoop-Signature": signature, "Content-Type": "application/json" } };
}

describe("HMAC helpers", () => {
  test("round-trips and rejects tampering, wrong secrets and stale timestamps", async () => {
    const { timestamp, signature } = await signPayload("k", '{"a":1}');
    expect(await verifySignature("k", timestamp, signature, '{"a":1}')).toEqual({ ok: true });
    expect((await verifySignature("k", timestamp, signature, '{"a":2}')).ok).toBe(false);
    expect((await verifySignature("other", timestamp, signature, '{"a":1}')).ok).toBe(false);
    const old = await signPayload("k", "x", Date.now() - 10 * 60_000);
    expect(await verifySignature("k", old.timestamp, old.signature, "x")).toEqual({ ok: false, reason: "stale or invalid timestamp" });
    expect((await verifySignature(undefined, timestamp, signature, "x")).ok).toBe(false);
    expect(await hmacHex("key", "The quick brown fox jumps over the lazy dog")).toBe(
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8", // RFC test vector
    );
  });
});

describe("Convex -> n8n request notifications", () => {
  test("sends a signed, minimal payload once per status change", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response("ok"))));
    const s = setup();
    const { alice, bob, drill } = await seed(s);
    const loanId = await bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-11", endDate: "2026-03-12" });
    await alice.as.mutation(api.loans.approve, { loanId });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(2);
    const [req, appr] = calls.map((c) => ({ body: JSON.parse(c.init.body as string), headers: c.init.headers as Record<string, string>, raw: c.init.body as string }));
    expect(req.body).toMatchObject({ event: "requested", eventId: `${loanId}:requested`, toolName: "Cordless drill", recipient: { name: "Alice", email: "alice@example.com", role: "lender" }, counterpartName: "Bob" });
    expect(appr.body).toMatchObject({ event: "approved", recipient: { name: "Bob", email: "bob@example.com", role: "borrower" } });
    // Data minimisation: no description, no counterpart email, no internal user ids.
    expect(req.raw).not.toMatch(/battery|batteries|bob@example.com|ownerId|borrowerId/);
    // Signature verifies with the outbound secret.
    expect(await verifySignature(OUT, req.headers["X-LendLoop-Timestamp"], req.headers["X-LendLoop-Signature"], req.raw)).toEqual({ ok: true });
  });

  test("retries with backoff, then records a visible failure instead of failing silently", async () => {
    const fetchMock = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const s = setup();
    const { bob, drill } = await seed(s);
    const loanId = await bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-11", endDate: "2026-03-12" });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS);

    const admin = await s.user("Ada", "admin@example.com");
    await s.t.run(async (ctx) => ctx.db.patch(admin.id, { role: "admin" }));
    const failures = await admin.as.query(api.admin.automationFailures, {});
    expect(failures).toHaveLength(1);
    expect(failures[0].detail).toMatch(/after 5 attempts \(HTTP 503\)/);
    expect((await bob.as.query(api.loans.myRequests, {}))[0].activity[0]).toMatchObject({ kind: "delivery_failed" });
    expect(loanId).toBeTruthy();
  });

  test("without n8n configured, events are skipped (and logged), not lost in a retry loop", async () => {
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const s = setup();
    const { bob, drill } = await seed(s);
    await bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-11", endDate: "2026-03-12" });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).not.toHaveBeenCalled();
    const d = await s.t.run((ctx) => ctx.db.query("webhookDeliveries").collect());
    expect(d[0]).toMatchObject({ status: "skipped", attempts: 1 });
  });
});

describe("n8n -> Convex HTTP endpoints", () => {
  async function overdueSetup() {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    const s = setup();
    const { alice, bob, drill } = await seed(s);
    const loanId = await bob.as.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-10", endDate: "2026-03-11" });
    await alice.as.mutation(api.loans.approve, { loanId });
    vi.setSystemTime(Date.parse("2026-03-14T08:00:00Z")); // three days past the due date
    return { s, bob, loanId };
  }

  test("rejects unsigned, tampered and wrongly-keyed requests with 401", async () => {
    const { s } = await overdueSetup();
    expect((await s.t.fetch("/n8n/overdue-loans", { method: "GET" })).status).toBe(401);
    expect((await s.t.fetch("/n8n/overdue-loans", { method: "GET", ...(await signedInit("", OUT)) })).status).toBe(401); // outbound key must not work inbound
    const body = JSON.stringify({ workflow: "x", executionId: "1" });
    const init = await signedInit(body);
    expect((await s.t.fetch("/n8n/workflow-errors", { method: "POST", ...init, body: body.replace("x", "y") })).status).toBe(401);
  });

  test("lists overdue loans with only the fields a reminder needs", async () => {
    const { s, loanId } = await overdueSetup();
    const res = await s.t.fetch("/n8n/overdue-loans", { method: "GET", ...(await signedInit("")) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      asOf: "2026-03-14",
      loans: [{ loanId, reminderKey: `reminder:${loanId}:2026-03-14`, borrowerName: "Bob", borrowerEmail: "bob@example.com", toolName: "Cordless drill", dueDate: "2026-03-11", daysOverdue: 3 }],
    });
  });

  test("reminder write-backs are idempotent and a same-day re-run sends nothing new", async () => {
    const { s, bob, loanId } = await overdueSetup();
    const body = JSON.stringify({ reminderKey: `reminder:${loanId}:2026-03-14`, loanId, status: "sent", channel: "mock-email" });
    const first = await s.t.fetch("/n8n/reminders", { method: "POST", ...(await signedInit(body)), body });
    const retry = await s.t.fetch("/n8n/reminders", { method: "POST", ...(await signedInit(body)), body });
    expect(await first.json()).toEqual({ recorded: true });
    expect(await retry.json()).toEqual({ recorded: false, reason: "duplicate" });
    const reminders = await s.t.run((ctx) => ctx.db.query("automationEvents").withIndex("by_kind", (q) => q.eq("kind", "reminder")).collect());
    expect(reminders).toHaveLength(1);

    const rerun = await s.t.fetch("/n8n/overdue-loans", { method: "GET", ...(await signedInit("")) });
    expect((await rerun.json()).loans).toEqual([]);
    expect((await bob.as.query(api.loans.myRequests, {}))[0].activity[0]).toMatchObject({ kind: "reminder", detail: "Overdue reminder sent (mock-email)" });
  });

  test("a failed reminder can be upgraded by a successful retry, still as one record", async () => {
    const { s, loanId } = await overdueSetup();
    const key = `reminder:${loanId}:2026-03-14`;
    for (const status of ["failed", "sent", "sent"]) {
      const body = JSON.stringify({ reminderKey: key, loanId, status, channel: "mock-email" });
      await s.t.fetch("/n8n/reminders", { method: "POST", ...(await signedInit(body)), body });
    }
    const rows = await s.t.run((ctx) => ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("idempotencyKey", key)).collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("sent");
  });

  test("validates write-back bodies (bad ids, mismatched keys, bad status)", async () => {
    const { s, loanId } = await overdueSetup();
    const bad = [
      { reminderKey: "reminder:nope:2026-03-14", loanId: "nope", status: "sent" },
      { reminderKey: `reminder:someoneelse:2026-03-14`, loanId, status: "sent" },
      { reminderKey: `reminder:${loanId}:2026-03-14`, loanId, status: "delivered" },
    ];
    for (const b of bad) {
      const body = JSON.stringify(b);
      expect((await s.t.fetch("/n8n/reminders", { method: "POST", ...(await signedInit(body)), body })).status).toBe(400);
    }
    const junk = "not json";
    expect((await s.t.fetch("/n8n/reminders", { method: "POST", ...(await signedInit(junk)), body: junk })).status).toBe(400);
  });

  test("notification write-backs and workflow errors are recorded once", async () => {
    const { s, bob, loanId } = await overdueSetup();
    const n = JSON.stringify({ eventId: `${loanId}:approved`, loanId, status: "sent", channel: "mock-email" });
    for (let i = 0; i < 2; i++) await s.t.fetch("/n8n/notifications", { method: "POST", ...(await signedInit(n)), body: n });
    const e = JSON.stringify({ executionId: "123", workflow: "LendLoop overdue reminders", node: "Fetch overdue loans", message: "ECONNREFUSED" });
    for (let i = 0; i < 2; i++) await s.t.fetch("/n8n/workflow-errors", { method: "POST", ...(await signedInit(e)), body: e });
    const events = await s.t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.filter((x) => x.kind === "notification")).toHaveLength(1);
    expect(events.filter((x) => x.kind === "workflow_error")).toHaveLength(1);
    expect((await bob.as.query(api.loans.myRequests, {}))[0].activity.map((a) => a.detail)).toContain("Borrower notified: approved (mock-email)");
    expect(internal).toBeTruthy();
  });
});
