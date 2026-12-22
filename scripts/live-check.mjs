#!/usr/bin/env node
// Runs the main business rules against the REAL Convex dev deployment (from .env.local),
// acting as test users via `npx convex run --identity`. Cleans up its own data afterwards.
//   node scripts/live-check.mjs
import { execFileSync } from "node:child_process";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function sh(cmd, args) {
  try { return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { ok: false, out: String(e.stdout || "") + String(e.stderr || e.message) }; }
}
// n8n checks run only when Convex has been connected to n8n (scripts/connect-convex-to-n8n.sh).
const N8N = /trycloudflare|https?:\/\//.test(sh("npx", ["convex", "env", "get", "N8N_REQUEST_WEBHOOK_URL"]).out);

const today = new Date();
const day = (n) => new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);
const who = (name, email) => ({ subject: `live-check-${email}`, issuer: "https://live-check.lendloop.test", name, email, emailVerified: true });
const ALICE = who("Alice Tester", "alice@lendloop.test");
const BOB = who("Bob Tester", "bob@lendloop.test");
const ADA = who("Ada Admin", "ada@lendloop.test");

function run(fn, args = {}, identity) {
  const cmd = ["convex", "run", fn, JSON.stringify(args)];
  if (identity) cmd.push("--identity", JSON.stringify(identity));
  try {
    const out = execFileSync("npx", cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    return { ok: true, value: out ? JSON.parse(out) : null };
  } catch (e) {
    return { ok: false, error: String(e.stderr || e.message) };
  }
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? `\n      ${String(detail).slice(0, 300)}` : ""}`); }
}
const denied = (r, re) => !r.ok && re.test(r.error);

console.log(`Live check against ${process.env.CONVEX_DEPLOYMENT ?? "the deployment in .env.local"}\n`);
run("testing:resetTestData");

try {
  check("signed-out visitor can't use protected functions", denied(run("tools:list", {}), /sign in/i));
  for (const u of [ALICE, BOB, ADA]) run("users:store", {}, u);
  check("users are created on sign-in as role=user", run("users:me", {}, BOB).value?.role === "user");

  const t = run("tools:create", { name: "Live-check drill", category: "power_tools", condition: "good", description: "secret description" }, ALICE);
  check("Alice lists a tool", t.ok, t.error);
  const toolId = t.value;
  check("empty name is rejected", denied(run("tools:create", { name: " ", category: "garden", condition: "good", description: "" }, ALICE), /name/i));

  const pub = run("tools:listPublic").value ?? [];
  const mine = pub.find((x) => x.name === "Live-check drill");
  check("public list shows name + category only", mine && Object.keys(mine).sort().join() === "category,name", JSON.stringify(mine));

  check("Bob can't edit Alice's tool", denied(run("tools:update", { toolId, name: "x", category: "garden", condition: "good", description: "" }, BOB), /own listings/i));
  check("Bob can't delete Alice's tool", denied(run("tools:remove", { toolId }, BOB), /own listings/i));
  check("Alice can't borrow her own tool", denied(run("loans:request", { toolId, startDate: day(1), endDate: day(2) }, ALICE), /own tool/i));
  check("past start date is rejected", denied(run("loans:request", { toolId, startDate: day(-2), endDate: day(1) }, BOB), /past/i));
  check("end before start is rejected", denied(run("loans:request", { toolId, startDate: day(3), endDate: day(2) }, BOB), /on or after/i));

  const req = run("loans:request", { toolId, startDate: day(0), endDate: day(2) }, BOB);
  check("Bob requests the tool for a date range", req.ok, req.error);
  const loanId = req.value;
  check("request shows in Alice's Incoming requests", (run("loans:incoming", {}, ALICE).value ?? []).some((l) => l._id === loanId && l.status === "pending"));
  check("request shows in Bob's My requests", (run("loans:myRequests", {}, BOB).value ?? []).some((l) => l._id === loanId));
  check("Bob can't approve his own request", denied(run("loans:approve", { loanId }, BOB), /can't act/i));
  check("Alice approves", run("loans:approve", { loanId }, ALICE).ok);

  const browse = (run("tools:list", { category: "power_tools" }, BOB).value ?? []).find((x) => x._id === toolId);
  check("tool now shows as On loan (category filter works)", browse?.availability?.status === "on_loan", JSON.stringify(browse?.availability));
  check("browse hides owner email, shows first name", browse && browse.ownerName === "Alice" && !JSON.stringify(browse).includes("@"), JSON.stringify(browse));
  check("overlapping request is rejected", denied(run("loans:request", { toolId, startDate: day(1), endDate: day(1) }, ADA), /already lent/i));
  check("Alice can't delete a tool that's on loan", denied(run("tools:remove", { toolId }, ALICE), /approved loan/i));
  if (N8N) {
    console.log("\n-- n8n integration (Docker) --");
    let events = [];
    for (let i = 0; i < 20; i++) {
      events = run("testing:eventsFor", { loanId }).value ?? [];
      if (events.filter((e) => e.kind === "notification").length >= 2) break;
      await sleep(3000);
    }
    const notes = events.filter((e) => e.kind === "notification").map((e) => e.detail);
    check("n8n verified Convex's signed webhooks and notified the lender (request)", notes.some((d) => d.startsWith("Lender notified: requested")), notes.join(" | "));
    check("n8n notified the borrower (approved) and its signed write-back was accepted", notes.some((d) => d.startsWith("Borrower notified: approved")), notes.join(" | "));
    const del = (run("testing:deliveries").value ?? []).filter((x) => x.eventId.startsWith(loanId));
    check("Convex recorded the webhooks as delivered", del.length >= 2 && del.every((x) => x.status === "delivered"), JSON.stringify(del.map((x) => [x.eventId.split(":")[1], x.status, x.attempts])));

    run("testing:makeOverdue", { loanId });
    const exec = () => sh("docker", ["compose", "exec", "-T", "-e", "N8N_RUNNERS_BROKER_PORT=5690", "n8n", "n8n", "execute", "--id=LendLoopRemindWf1"]);
    const r1 = exec();
    check("overdue-reminder workflow runs in n8n", r1.ok && /success/i.test(r1.out), r1.out.slice(-300));
    const rem = () => (run("testing:eventsFor", { loanId }).value ?? []).filter((e) => e.kind === "reminder");
    check("reminder was sent and written back to Convex", rem().some((e) => e.status === "sent"), JSON.stringify(rem()));
    exec();
    check("re-running the workflow the same day doesn't duplicate the reminder", rem().length === 1, JSON.stringify(rem()));
    const act = (run("loans:myRequests", {}, BOB).value ?? []).find((l) => l._id === loanId)?.activity ?? [];
    check("borrower sees the automation activity on the loan", act.some((a) => /reminder sent/i.test(a.detail)), JSON.stringify(act));
    console.log("-- end n8n --\n");
  } else {
    console.log("(n8n not connected yet: skipping integration checks)");
  }
  check("Bob can't mark it returned", denied(run("loans:markReturned", { loanId }, BOB), /can't act/i));
  check("Alice marks it returned", run("loans:markReturned", { loanId }, ALICE).ok);
  if (N8N) await sleep(4000); // let the "returned" webhook go out before checking

  const d = run("testing:deliveries").value ?? [];
  const evs = d.filter((x) => x.eventId.startsWith(loanId)).map((x) => x.eventId.split(":")[1]).sort();
  check("a webhook was queued for each status change (requested, approved, returned)", evs.join() === "approved,requested,returned", evs.join());
  const p = d.find((x) => x.eventId === `${loanId}:approved`);
  check("webhook payload is minimal (no description, no other email)", p && !p.payload.includes("secret description") && !p.payload.includes("alice@"), p?.payload);

  check("Bob can't use admin functions", denied(run("admin:allLoans", {}, BOB), /admins only/i));
  run("users:setRole", { email: "ada@lendloop.test", role: "admin" });
  check("admin sees all loans", (run("admin:allLoans", {}, ADA).value ?? []).some((l) => l._id === loanId));
  const alice = (run("admin:users", {}, ADA).value ?? []).find((u) => u.email === "alice@lendloop.test");
  check("admin marks Alice a Trusted Lender", run("admin:setTrustedLender", { userId: alice?._id, trusted: true }, ADA).ok);
  check("Trusted Lender badge shows to others", (run("tools:list", {}, BOB).value ?? []).find((x) => x._id === toolId)?.ownerTrusted === true);
  check("admin removes Alice's listing", run("admin:removeListing", { toolId }, ADA).ok);
  check("removed listing is gone from the public page", !(run("tools:listPublic").value ?? []).some((x) => x.name === "Live-check drill"));
} finally {
  const r = run("testing:resetTestData");
  console.log(`\n${pass} passed, ${fail} failed. Cleanup: ${r.ok ? `${r.value.removed} test records removed` : r.error}`);
  process.exit(fail ? 1 : 0);
}
