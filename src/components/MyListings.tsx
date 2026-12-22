"use client";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { CATEGORIES, CATEGORY_ICONS, CATEGORY_LABELS, CONDITION_LABELS, formatDate } from "@/lib/format";
import { Badge, Empty, ErrorText, useAction } from "./ui";

type Fields = { name: string; category: string; condition: string; description: string };
const BLANK: Fields = { name: "", category: "power_tools", condition: "good", description: "" };

function ListingForm({ initial, toolId, onDone }: { initial: Fields; toolId?: Id<"tools">; onDone: () => void }) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const [f, setF] = useState(initial);
  const { run, busy, error } = useAction(async () => {
    const args = { ...f, category: f.category as never, condition: f.condition as never };
    if (toolId) await update({ toolId, ...args });
    else await create(args);
  });
  const set = (k: keyof Fields) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run()) onDone(); }}>
      <h3 className="font-semibold">{toolId ? "Edit listing" : "List a tool"}</h3>
      <label className="block"><span className="label">Name</span><input className="input" required maxLength={80} value={f.name} onChange={set("name")} placeholder="e.g. Cordless drill" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label><span className="label">Category</span>
          <select className="input" value={f.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</select>
        </label>
        <label><span className="label">Condition</span>
          <select className="input" value={f.condition} onChange={set("condition")}>{Object.entries(CONDITION_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
      </div>
      <label className="block"><span className="label">Short description</span>
        <textarea className="input" rows={2} maxLength={500} value={f.description} onChange={set("description")} placeholder="Anything a borrower should know" />
      </label>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : toolId ? "Save changes" : "List tool"}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export default function MyListings() {
  const tools = useQuery(api.tools.mine);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | "new" | null>(null);
  const { run, error } = useAction(remove);

  return (
    <section className="space-y-4">
      {editing === "new" ? (
        <ListingForm initial={BLANK} onDone={() => setEditing(null)} />
      ) : (
        <button className="btn btn-primary" onClick={() => setEditing("new")}>+ List a tool</button>
      )}
      <ErrorText>{error}</ErrorText>
      {tools === undefined ? (
        <p className="text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <Empty>You haven&apos;t listed anything yet.</Empty>
      ) : (
        <ul className="space-y-3">
          {tools.map((t) =>
            editing === t._id ? (
              <li key={t._id}><ListingForm initial={t} toolId={t._id} onDone={() => setEditing(null)} /></li>
            ) : (
              <li key={t._id} className="card flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{CATEGORY_ICONS[t.category]} {t.name}</h3>
                  <p className="text-sm text-stone-500">{CATEGORY_LABELS[t.category]} · {CONDITION_LABELS[t.condition]}{t.pendingRequests > 0 && ` · ${t.pendingRequests} pending request${t.pendingRequests > 1 ? "s" : ""}`}</p>
                </div>
                <div className="flex items-center gap-2">
                  {t.availability.status === "available" && <Badge status="available">Available</Badge>}
                  {t.availability.status === "reserved" && <Badge status="reserved">Reserved from {formatDate(t.availability.from!)}</Badge>}
                  {t.availability.status === "on_loan" && <Badge status="on_loan">On loan</Badge>}
                  <button className="btn" onClick={() => setEditing(t._id)}>Edit</button>
                  <button className="btn btn-danger" onClick={() => confirm(`Delete "${t.name}"? Pending requests will be declined.`) && run({ toolId: t._id })}>Delete</button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
