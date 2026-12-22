"use client";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import { formatDate, timeAgo } from "@/lib/format";
import { Badge, Empty, ErrorText, useAction } from "./ui";

export type LoanView = FunctionReturnType<typeof api.loans.myRequests>[number];

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending", approved: "Approved", declined: "Declined", cancelled: "Cancelled", returned: "Returned",
};

export function Activity({ items }: { items: LoanView["activity"] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-2 space-y-0.5 text-xs text-stone-500">
      {items.map((a, i) => (
        <li key={i} className={a.status === "failed" ? "text-red-700" : undefined}>
          {a.status === "failed" ? "⚠" : "⚡"} {a.detail} · {timeAgo(a.at)}
        </li>
      ))}
    </ul>
  );
}

export function LoanCard({ loan, who, actions }: { loan: LoanView; who: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <li className="card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{loan.toolName}{loan.toolRemoved && <span className="ml-1 text-xs font-normal text-stone-400">(listing removed)</span>}</h3>
          <p className="text-sm text-stone-500">{who} · {formatDate(loan.startDate)} to {formatDate(loan.endDate)}</p>
        </div>
        <div className="flex items-center gap-2">
          {loan.overdue ? <Badge status="overdue">Overdue</Badge> : <Badge status={loan.status}>{STATUS_LABEL[loan.status]}</Badge>}
          {actions}
        </div>
      </div>
      <Activity items={loan.activity} />
    </li>
  );
}

export function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  const { run, busy, error } = useAction(cancel);
  if (loans === undefined) return <p className="text-stone-500">Loading…</p>;
  if (!loans.length) return <Empty>You haven&apos;t asked to borrow anything yet.</Empty>;
  return (
    <section>
      <ErrorText>{error}</ErrorText>
      <ul className="space-y-3">
        {loans.map((l) => (
          <LoanCard
            key={l._id}
            loan={l}
            who={<>from {l.ownerName}{l.ownerTrusted && <span className="text-amber-700" title="Trusted Lender"> ★</span>}</>}
            actions={l.status === "pending" && <button className="btn" disabled={busy} onClick={() => run({ loanId: l._id })}>Cancel</button>}
          />
        ))}
      </ul>
    </section>
  );
}

export function Incoming() {
  const loans = useQuery(api.loans.incoming);
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const returned = useMutation(api.loans.markReturned);
  const act = useAction(async (fn: typeof approve, loanId: LoanView["_id"]) => fn({ loanId }));
  if (loans === undefined) return <p className="text-stone-500">Loading…</p>;
  if (!loans.length) return <Empty>No one has asked to borrow your tools yet.</Empty>;
  return (
    <section>
      <ErrorText>{act.error}</ErrorText>
      <ul className="space-y-3">
        {loans.map((l) => (
          <LoanCard
            key={l._id}
            loan={l}
            who={`requested by ${l.borrowerName}`}
            actions={
              <>
                {l.status === "pending" && (
                  <>
                    <button className="btn btn-primary" disabled={act.busy} onClick={() => act.run(approve, l._id)}>Approve</button>
                    <button className="btn" disabled={act.busy} onClick={() => act.run(decline, l._id)}>Decline</button>
                  </>
                )}
                {l.status === "approved" && (
                  <button className="btn" disabled={act.busy} onClick={() => act.run(returned, l._id)}>Mark returned</button>
                )}
              </>
            }
          />
        ))}
      </ul>
    </section>
  );
}
