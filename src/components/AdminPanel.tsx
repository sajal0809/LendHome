"use client";
import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { timeAgo } from "@/lib/format";
import { LoanCard } from "./Loans";
import { Empty, ErrorText, useAction } from "./ui";

export default function AdminPanel() {
  const loans = useQuery(api.admin.allLoans);
  const users = useQuery(api.admin.users);
  const failures = useQuery(api.admin.automationFailures);
  const tools = useQuery(api.tools.list, {});
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const removeListing = useMutation(api.admin.removeListing);
  const act = useAction(async (f: () => Promise<unknown>) => f());

  return (
    <div className="space-y-8">
      <ErrorText>{act.error}</ErrorText>

      <section>
        <h2 className="mb-3 font-semibold">Automation failures</h2>
        {failures === undefined ? null : failures.length === 0 ? (
          <Empty>No failed automations. 🎉</Empty>
        ) : (
          <ul className="space-y-2">
            {failures.map((f) => (
              <li key={f._id} className="card border-red-200 text-sm text-red-800">⚠ {f.detail} <span className="text-stone-500">· {timeAgo(f.at)}</span></li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Members</h2>
        <ul className="card divide-y divide-stone-100 p-0">
          {users?.map((u) => (
            <li key={u._id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span>
                {u.name} <span className="text-stone-400">{u.email}</span>
                {u.role === "admin" && <span className="ml-2 rounded bg-stone-800 px-1.5 text-xs text-white">admin</span>}
              </span>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={u.trustedLender} disabled={act.busy} onChange={(e) => act.run(() => setTrusted({ userId: u._id, trusted: e.target.checked }))} />
                Trusted Lender
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">All listings</h2>
        <ul className="card divide-y divide-stone-100 p-0">
          {tools?.map((t) => (
            <li key={t._id} className="flex items-center justify-between px-4 py-2.5 text-sm">
              <span>{t.name} <span className="text-stone-400">by {t.ownerName}</span></span>
              <button className="btn btn-danger" disabled={act.busy} onClick={() => confirm(`Remove "${t.name}" from LendLoop?`) && act.run(() => removeListing({ toolId: t._id }))}>Remove</button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">All loans</h2>
        {loans === undefined ? null : loans.length === 0 ? (
          <Empty>No loans yet.</Empty>
        ) : (
          <ul className="space-y-3">
            {loans.map((l) => <LoanCard key={l._id} loan={l} who={`${l.borrowerName} from ${l.ownerName}`} />)}
          </ul>
        )}
      </section>
    </div>
  );
}
