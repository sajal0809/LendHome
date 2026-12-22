"use client";
import { useState } from "react";
import { errorMessage } from "@/lib/format";

/** Runs a mutation, tracking busy state and turning server errors into a message. */
export function useAction<A extends unknown[]>(fn: (...a: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(...a: A) {
    setBusy(true);
    setError(null);
    try {
      await fn(...a);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error, setError };
}

export function ErrorText({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="mt-2 text-sm text-red-700">{children}</p>;
}

const STATUS_STYLES: Record<string, string> = {
  available: "bg-brand-100 text-brand-900",
  reserved: "bg-sky-100 text-sky-800",
  on_loan: "bg-amber-100 text-amber-800",
  pending: "bg-sky-100 text-sky-800",
  approved: "bg-brand-100 text-brand-900",
  declined: "bg-stone-200 text-stone-600",
  cancelled: "bg-stone-200 text-stone-600",
  returned: "bg-stone-100 text-stone-600",
  overdue: "bg-red-100 text-red-800",
};

export function Badge({ status, children }: { status: string; children: React.ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[status] ?? "bg-stone-100"}`}>{children}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="card text-center text-stone-500">{children}</p>;
}
