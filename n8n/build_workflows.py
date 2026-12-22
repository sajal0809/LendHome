"""Builds the exported n8n workflow JSON files.

Kept as code so the Code-node JavaScript is readable and reviewable here,
and the exported JSON never contains secrets: they are read from n8n's
environment ($env) at runtime.
"""
import json, uuid, pathlib

OUT = pathlib.Path(__file__).parent / "workflows"
ERROR_WORKFLOW_ID = "LendLoopErrorWf1"
RETRY = {"retryOnFail": True, "maxTries": 4, "waitBetweenTries": 3000}

SIGN_HELPER = r"""
const crypto = require('crypto');
function sign(rawBody) {
  const secret = $env.N8N_TO_CONVEX_SECRET;
  if (!secret) throw new Error('N8N_TO_CONVEX_SECRET is not set in the n8n environment');
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return { timestamp, signature, rawBody };
}
"""

def node(name, type_, version, params, pos, **extra):
    return {"parameters": params, "id": str(uuid.uuid5(uuid.NAMESPACE_URL, name + type_)), "name": name,
            "type": type_, "typeVersion": version, "position": pos, **extra}

def code(name, js, pos, **extra):
    return node(name, "n8n-nodes-base.code", 2, {"jsCode": js.strip()}, pos, **extra)

def http(name, method, path, pos, with_body):
    p = {
        "method": method,
        "url": "={{ $env.CONVEX_SITE_URL }}" + path,
        "sendHeaders": True,
        "headerParameters": {"parameters": [
            {"name": "X-LendLoop-Timestamp", "value": "={{ $json.timestamp }}"},
            {"name": "X-LendLoop-Signature", "value": "={{ $json.signature }}"},
        ]},
        "options": {"timeout": 10000},
    }
    if with_body:
        p.update({"sendBody": True, "contentType": "raw", "rawContentType": "application/json", "body": "={{ $json.rawBody }}"})
    return node(name, "n8n-nodes-base.httpRequest", 4.2, p, pos, **RETRY)

def connect(*pairs):
    c = {}
    for src, dst, *idx in pairs:
        out = idx[0] if idx else 0
        c.setdefault(src, {"main": []})
        while len(c[src]["main"]) <= out: c[src]["main"].append([])
        c[src]["main"][out].append({"node": dst, "type": "main", "index": 0})
    return c

def workflow(id_, name, nodes, connections, error_workflow=True):
    settings = {"executionOrder": "v1", "saveDataErrorExecution": "all", "saveDataSuccessExecution": "all"}
    if error_workflow: settings["errorWorkflow"] = ERROR_WORKFLOW_ID
    return {"id": id_, "name": name, "active": False, "nodes": nodes, "connections": connections,
            "settings": settings, "pinData": {}, "tags": []}

# ---------------------------------------------------------------- 1. request notifications
verify = r"""
// Verify the HMAC signature Convex put on the raw request body before trusting anything in it.
const crypto = require('crypto');
const secret = $env.CONVEX_TO_N8N_SECRET;
const item = $input.first();
const headers = item.json.headers || {};
const ts = String(headers['x-lendloop-timestamp'] || '');
const sig = String(headers['x-lendloop-signature'] || '').toLowerCase();
const raw = item.binary && item.binary.data ? (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8') : '';

let valid = false, reason = '', event = null;
if (!secret) reason = 'CONVEX_TO_N8N_SECRET not set';
else if (!ts || !sig) reason = 'missing signature headers';
else if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) reason = 'stale or invalid timestamp';
else {
  const expected = crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
  valid = expected.length === sig.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
  if (!valid) reason = 'bad signature';
}
if (valid) {
  try { event = JSON.parse(raw); } catch (e) { valid = false; reason = 'invalid JSON'; }
}
if (!valid) console.warn(`[lendloop] rejected webhook: ${reason}`);
return [{ json: { valid, reason, event } }];
"""

build_message = r"""
// Turn the event into a short notification. Uses only the fields Convex sent (already minimised).
const e = $('Verify signature').first().json.event;
const range = `${e.startDate} to ${e.endDate}`;
const text = {
  requested: `Hi ${e.recipient.name}, ${e.counterpartName} would like to borrow your ${e.toolName} (${range}). Open LendLoop to approve or decline.`,
  cancelled: `Hi ${e.recipient.name}, ${e.counterpartName} cancelled their request for your ${e.toolName} (${range}).`,
  approved:  `Hi ${e.recipient.name}, ${e.counterpartName} approved your request for the ${e.toolName} (${range}).`,
  declined:  `Hi ${e.recipient.name}, your request for the ${e.toolName} (${range}) was declined.`,
  returned:  `Hi ${e.recipient.name}, ${e.counterpartName} marked the ${e.toolName} as returned. Thanks for borrowing responsibly!`,
}[e.event] || `Update on ${e.toolName}: ${e.event}`;
return [{ json: { eventId: e.eventId, loanId: e.loanId, to: e.recipient.email, subject: `LendLoop: ${e.toolName} ${e.event}`, text } }];
"""

send_mock = r"""
// Mock notification channel: logs the message instead of sending real email.
// Swap this node for Gmail/SMTP/Slack in production; the rest of the flow stays the same.
return $input.all().map((item) => {
  const { to, subject, text } = item.json;
  const ok = Boolean(to);
  console.log(`[lendloop mock-email] to=${to || '(none)'} subject="${subject}" body="${text}"`);
  return { json: { ...item.json, status: ok ? 'sent' : 'failed', channel: 'mock-email' } };
});
"""

sign_notification = SIGN_HELPER + r"""
// Report the outcome back to Convex (idempotent: keyed by eventId on the Convex side).
return $input.all().map((item) => {
  const { eventId, loanId, status, channel } = item.json;
  return { json: sign(JSON.stringify({ eventId, loanId, status, channel })) };
});
"""

wf1_nodes = [
    node("Convex webhook", "n8n-nodes-base.webhook", 2,
         {"httpMethod": "POST", "path": "lendloop-request-event", "responseMode": "responseNode", "options": {"rawBody": True}},
         [0, 300], webhookId=str(uuid.uuid5(uuid.NAMESPACE_URL, "lendloop-request-event"))),
    code("Verify signature", verify, [220, 300]),
    node("Signature valid?", "n8n-nodes-base.if", 2, {
        "conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict"},
                       "conditions": [{"id": "c1", "leftValue": "={{ $json.valid }}", "rightValue": "",
                                       "operator": {"type": "boolean", "operation": "true", "singleValue": True}}],
                       "combinator": "and"},
        "options": {}}, [440, 300]),
    node("Accept (202)", "n8n-nodes-base.respondToWebhook", 1.1,
         {"respondWith": "json", "responseBody": "={{ { \"accepted\": true } }}", "options": {"responseCode": 202}}, [660, 200]),
    node("Reject (401)", "n8n-nodes-base.respondToWebhook", 1.1,
         {"respondWith": "json", "responseBody": "={{ { \"error\": \"invalid signature\" } }}", "options": {"responseCode": 401}}, [660, 420]),
    code("Build message", build_message, [880, 200]),
    code("Send notification (mock email)", send_mock, [1100, 200]),
    code("Sign write-back", sign_notification, [1320, 200]),
    http("Record in Convex", "POST", "/n8n/notifications", [1540, 200], True),
]
wf1 = workflow("LendLoopNotifyWf1", "LendLoop: request notifications", wf1_nodes, connect(
    ("Convex webhook", "Verify signature"), ("Verify signature", "Signature valid?"),
    ("Signature valid?", "Accept (202)", 0), ("Signature valid?", "Reject (401)", 1),
    ("Accept (202)", "Build message"), ("Build message", "Send notification (mock email)"),
    ("Send notification (mock email)", "Sign write-back"), ("Sign write-back", "Record in Convex")))

# ---------------------------------------------------------------- 2. overdue reminders
sign_get = SIGN_HELPER + r"""
// GET has no body: sign the empty string together with the timestamp.
return [{ json: sign('') }];
"""
split = r"""
// One item per overdue loan. An empty list ends the run quietly (nothing to remind).
const loans = $input.first().json.loans || [];
console.log(`[lendloop] ${loans.length} overdue loan(s) to remind`);
return loans.map((loan) => ({ json: loan }));
"""
send_reminder = r"""
// Mock reminder: logs instead of emailing. Only the borrower's first name, email, tool and due date are used.
return $input.all().map((item) => {
  const l = item.json;
  const days = l.daysOverdue === 1 ? '1 day' : `${l.daysOverdue} days`;
  console.log(`[lendloop mock-email] to=${l.borrowerEmail} subject="Reminder: please return the ${l.toolName}" body="Hi ${l.borrowerName}, the ${l.toolName} was due back on ${l.dueDate} (${days} ago). Please return it to its owner."`);
  return { json: { reminderKey: l.reminderKey, loanId: l.loanId, status: 'sent', channel: 'mock-email' } };
});
"""
sign_reminder = SIGN_HELPER + r"""
// Write-back is idempotent: Convex stores at most one reminder per reminderKey (loan + day).
return $input.all().map((item) => {
  const { reminderKey, loanId, status, channel } = item.json;
  return { json: sign(JSON.stringify({ reminderKey, loanId, status, channel })) };
});
"""
wf2_nodes = [
    node("Every day at 09:00", "n8n-nodes-base.scheduleTrigger", 1.2,
         {"rule": {"interval": [{"field": "cronExpression", "expression": "0 9 * * *"}]}}, [0, 300]),
    node("Run now (manual test)", "n8n-nodes-base.manualTrigger", 1, {}, [0, 480]),
    code("Sign request", sign_get, [220, 300]),
    http("Fetch overdue loans", "GET", "/n8n/overdue-loans", [440, 300], False),
    code("One item per loan", split, [660, 300]),
    code("Send reminder (mock email)", send_reminder, [880, 300]),
    code("Sign write-back", sign_reminder, [1100, 300]),
    http("Record reminder in Convex", "POST", "/n8n/reminders", [1320, 300], True),
]
wf2 = workflow("LendLoopRemindWf1", "LendLoop: overdue reminders", wf2_nodes, connect(
    ("Every day at 09:00", "Sign request"), ("Run now (manual test)", "Sign request"), ("Sign request", "Fetch overdue loans"),
    ("Fetch overdue loans", "One item per loan"), ("One item per loan", "Send reminder (mock email)"),
    ("Send reminder (mock email)", "Sign write-back"), ("Sign write-back", "Record reminder in Convex")))

# ---------------------------------------------------------------- 3. error workflow
sign_error = SIGN_HELPER + r"""
// Runs when any LendLoop workflow fails (after its retries). Reports the failure to Convex,
// where admins see it in the app, so failed runs are never silent.
const d = $input.first().json;
const report = {
  executionId: String(d.execution?.id ?? `manual-${Date.now()}`),
  workflow: d.workflow?.name ?? 'unknown',
  node: d.execution?.lastNodeExecuted ?? 'unknown',
  message: String(d.execution?.error?.message ?? 'unknown error').slice(0, 300),
};
console.error(`[lendloop] workflow failed: ${JSON.stringify(report)}`);
return [{ json: sign(JSON.stringify(report)) }];
"""
wf3_nodes = [
    node("On workflow error", "n8n-nodes-base.errorTrigger", 1, {}, [0, 300]),
    code("Sign error report", sign_error, [220, 300]),
    http("Report to Convex", "POST", "/n8n/workflow-errors", [440, 300], True),
]
wf3 = workflow(ERROR_WORKFLOW_ID, "LendLoop: error handler", wf3_nodes, connect(
    ("On workflow error", "Sign error report"), ("Sign error report", "Report to Convex")), error_workflow=False)

for fname, wf in [("1-request-notifications.json", wf1), ("2-overdue-reminders.json", wf2), ("3-error-handler.json", wf3)]:
    (OUT / fname).write_text(json.dumps(wf, indent=2) + "\n")
    print("wrote", fname)
