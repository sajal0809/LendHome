"use client";
import { SignInButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { CATEGORY_ICONS, CATEGORY_LABELS } from "@/lib/format";

export default function Home() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <main className="mx-auto max-w-4xl px-5 py-12">
      <header className="mb-12 text-center">
        <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-brand-600">LendLoop</p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Borrow what you need. Lend what you don&apos;t.</h1>
        <p className="mx-auto mt-4 max-w-xl text-stone-600">
          A neighbourhood board for sharing tools: drills, ladders, tents, stand mixers. Ask a neighbour instead of buying something you&apos;ll use once.
        </p>
        <div className="mt-8">
          <Unauthenticated>
            <SignInButton mode="modal" forceRedirectUrl="/app">
              <button className="btn btn-primary px-5 py-2.5 text-base">Sign in to lend or borrow</button>
            </SignInButton>
          </Unauthenticated>
          <Authenticated>
            <Link href="/app" className="btn btn-primary px-5 py-2.5 text-base">Open your LendLoop</Link>
          </Authenticated>
        </div>
      </header>

      <section>
        <h2 className="mb-4 text-lg font-semibold">Tools available in the neighbourhood</h2>
        {tools === undefined ? (
          <p className="text-stone-500">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="card text-stone-500">No tools listed yet. Be the first to lend one!</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((t, i) => (
              <li key={i} className="card flex items-center gap-3">
                <span className="text-2xl" aria-hidden>{CATEGORY_ICONS[t.category]}</span>
                <span>
                  <span className="block font-medium">{t.name}</span>
                  <span className="text-sm text-stone-500">{CATEGORY_LABELS[t.category]}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
