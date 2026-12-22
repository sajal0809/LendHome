import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { httpAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { verifySignature } from "./lib/hmac";

/**
 * Endpoints called by n8n. Every request must carry a valid HMAC signature made
 * with N8N_TO_CONVEX_SECRET (a different secret from the outbound direction).
 * Unsigned, tampered or stale requests get 401 before anything is read or written.
 */
const http = httpRouter();
const MAX_BODY = 16 * 1024;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function authenticate(req: Request): Promise<{ ok: true; body: string } | { ok: false; res: Response }> {
  const body = await req.text();
  if (body.length > MAX_BODY) return { ok: false, res: json(413, { error: "payload too large" }) };
  const check = await verifySignature(
    process.env.N8N_TO_CONVEX_SECRET,
    req.headers.get("x-lendloop-timestamp"),
    req.headers.get("x-lendloop-signature"),
    body,
  );
  if (!check.ok) {
    console.warn(`Rejected n8n call to ${new URL(req.url).pathname}: ${check.reason}`);
    return { ok: false, res: json(401, { error: "invalid signature" }) };
  }
  return { ok: true, body };
}

function parse<T>(body: string, required: (keyof T)[]): T | null {
  try {
    const obj = JSON.parse(body);
    if (!obj || typeof obj !== "object") return null;
    for (const k of required) if (typeof obj[k] !== "string" || !obj[k]) return null;
    return obj as T;
  } catch {
    return null;
  }
}

const STATUSES = new Set(["sent", "failed"]);

async function safeLoanId(ctx: ActionCtx, id: string): Promise<Id<"loans"> | null> {
  // Ids arrive as untrusted strings; a malformed id must be a 400, not a crash.
  try {
    return (await ctx.runQuery(internal.httpHelpers.normalizeLoanId, { id })) as Id<"loans"> | null;
  } catch {
    return null;
  }
}

http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await authenticate(req);
    if (!auth.ok) return auth.res;
    return json(200, await ctx.runQuery(internal.automation.overdueLoans, {}));
  }),
});

http.route({
  path: "/n8n/reminders",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await authenticate(req);
    if (!auth.ok) return auth.res;
    const b = parse<{ reminderKey: string; loanId: string; status: string; channel: string }>(auth.body, ["reminderKey", "loanId", "status"]);
    if (!b || !STATUSES.has(b.status) || !b.reminderKey.startsWith(`reminder:${b.loanId}:`)) return json(400, { error: "bad request" });
    const loanId = await safeLoanId(ctx, b.loanId);
    if (!loanId) return json(400, { error: "unknown loan" });
    const r = await ctx.runMutation(internal.automation.recordReminder, {
      reminderKey: b.reminderKey,
      loanId,
      status: b.status as "sent" | "failed",
      channel: String(b.channel ?? "mock").slice(0, 40),
    });
    return json(200, r);
  }),
});

http.route({
  path: "/n8n/notifications",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await authenticate(req);
    if (!auth.ok) return auth.res;
    const b = parse<{ eventId: string; loanId: string; status: string; channel: string }>(auth.body, ["eventId", "loanId", "status"]);
    if (!b || !STATUSES.has(b.status) || !b.eventId.startsWith(`${b.loanId}:`)) return json(400, { error: "bad request" });
    const loanId = await safeLoanId(ctx, b.loanId);
    if (!loanId) return json(400, { error: "unknown loan" });
    const r = await ctx.runMutation(internal.automation.recordNotification, {
      eventId: b.eventId,
      loanId,
      status: b.status as "sent" | "failed",
      channel: String(b.channel ?? "mock").slice(0, 40),
    });
    return json(200, r);
  }),
});

http.route({
  path: "/n8n/workflow-errors",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await authenticate(req);
    if (!auth.ok) return auth.res;
    const b = parse<{ executionId: string; workflow: string; node: string; message: string }>(auth.body, ["executionId", "workflow"]);
    if (!b) return json(400, { error: "bad request" });
    const r = await ctx.runMutation(internal.automation.recordWorkflowError, {
      executionId: b.executionId.slice(0, 100),
      workflow: b.workflow.slice(0, 100),
      node: String(b.node ?? "unknown").slice(0, 100),
      message: String(b.message ?? "").slice(0, 300),
    });
    return json(200, r);
  }),
});

export default http;
