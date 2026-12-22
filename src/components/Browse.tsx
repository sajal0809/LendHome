"use client";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { CATEGORIES, CATEGORY_ICONS, CATEGORY_LABELS, CONDITION_LABELS, formatDate, todayISO } from "@/lib/format";
import { Badge, Empty, ErrorText, useAction } from "./ui";

type Category = (typeof CATEGORIES)[number];

function RequestForm({ toolId, onSent, onCancel }: { toolId: Id<"tools">; onSent: () => void; onCancel: () => void }) {
  const request = useMutation(api.loans.request);
  const today = todayISO();
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const { run, busy, error } = useAction(request);
  return (
    <form
      className="mt-3 rounded-lg bg-stone-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run({ toolId, startDate: start, endDate: end })) onSent();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <label><span className="label">From</span><input className="input" type="date" min={today} value={start} required onChange={(e) => { setStart(e.target.value); if (end < e.target.value) setEnd(e.target.value); }} /></label>
        <label><span className="label">Until</span><input className="input" type="date" min={start} value={end} required onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="mt-3 flex gap-2">
        <button className="btn btn-primary" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default function Browse() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.list, category ? { category: category as never } : {});
  const [requesting, setRequesting] = useState<Id<"tools"> | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  return (
    <section>
      <div className="mb-4 flex flex-wrap gap-2">
        <button className={`btn ${category === "" ? "btn-primary" : ""}`} onClick={() => setCategory("")}>All</button>
        {CATEGORIES.map((c) => (
          <button key={c} className={`btn ${category === c ? "btn-primary" : ""}`} onClick={() => setCategory(c)}>
            {CATEGORY_ICONS[c]} {CATEGORY_LABELS[c]}
          </button>
        ))}
      </div>
      {sent && <p className="mb-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-900">Request sent for {sent}. You&apos;ll find it under My requests.</p>}
      {tools === undefined ? (
        <p className="text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <Empty>No tools in this category yet.</Empty>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {tools.map((t) => (
            <li key={t._id} className="card">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{CATEGORY_ICONS[t.category]} {t.name}</h3>
                  <p className="text-sm text-stone-500">
                    {CATEGORY_LABELS[t.category]} · {CONDITION_LABELS[t.condition]} · lent by {t.isMine ? "you" : t.ownerName}
                    {t.ownerTrusted && <span className="ml-1 text-amber-700" title="Trusted Lender">★</span>}
                  </p>
                </div>
                {t.availability.status === "available" && <Badge status="available">Available</Badge>}
                {t.availability.status === "reserved" && <Badge status="reserved">Reserved from {formatDate(t.availability.from!)}</Badge>}
                {t.availability.status === "on_loan" && <Badge status="on_loan">On loan until {formatDate(t.availability.until!)}</Badge>}
              </div>
              {t.description && <p className="mt-2 text-sm text-stone-700">{t.description}</p>}
              {!t.isMine && requesting !== t._id && (
                <button className="btn mt-3" onClick={() => { setRequesting(t._id); setSent(null); }}>Request to borrow</button>
              )}
              {requesting === t._id && (
                <RequestForm toolId={t._id} onSent={() => { setRequesting(null); setSent(t.name); }} onCancel={() => setRequesting(null)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
