"use client";
import { UserButton } from "@clerk/nextjs";
import { AuthLoading, Authenticated, useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import Browse from "@/components/Browse";
import MyListings from "@/components/MyListings";
import { Incoming, MyRequests } from "@/components/Loans";
import AdminPanel from "@/components/AdminPanel";

type Tab = "browse" | "listings" | "requests" | "incoming" | "admin";

/** Keeps the Convex users row in sync with the Clerk identity after sign-in. */
function useStoreUser() {
  const { isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [synced, setSynced] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return;
    store({}).then(() => setSynced(true)).catch(() => setSynced(false));
  }, [isAuthenticated, store]);
  return synced;
}

function Dashboard() {
  const synced = useStoreUser();
  const me = useQuery(api.users.me, synced ? {} : "skip");
  const incoming = useQuery(api.loans.incoming, synced ? {} : "skip");
  const [tab, setTab] = useState<Tab>("browse");
  const pending = incoming?.filter((l) => l.status === "pending").length ?? 0;

  if (!synced || !me) return <p className="p-8 text-stone-500">Setting up your account…</p>;

  const tabs: [Tab, string][] = [
    ["browse", "All tools"],
    ["listings", "My listings"],
    ["requests", "My requests"],
    ["incoming", pending ? `Incoming requests (${pending})` : "Incoming requests"],
    ...(me.role === "admin" ? ([["admin", "Admin"]] as [Tab, string][]) : []),
  ];

  return (
    <>
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-stone-200" role="tablist">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? "border-brand-600 text-brand-700" : "border-transparent text-stone-500 hover:text-stone-800"}`}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "browse" && <Browse />}
      {tab === "listings" && <MyListings />}
      {tab === "requests" && <MyRequests />}
      {tab === "incoming" && <Incoming />}
      {tab === "admin" && me.role === "admin" && <AdminPanel />}
    </>
  );
}

export default function AppPage() {
  const me = useQuery(api.users.me);
  return (
    <main className="mx-auto max-w-5xl px-5 py-6">
      <header className="mb-6 flex items-center justify-between">
        <Link href="/" className="text-lg font-bold text-brand-700">LendLoop</Link>
        <div className="flex items-center gap-3 text-sm">
          {me?.trustedLender && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">★ Trusted Lender</span>}
          {me?.role === "admin" && <span className="rounded-full bg-stone-800 px-2 py-0.5 text-xs font-medium text-white">Admin</span>}
          <UserButton />
        </div>
      </header>
      <AuthLoading><p className="text-stone-500">Loading…</p></AuthLoading>
      <Authenticated><Dashboard /></Authenticated>
    </main>
  );
}
