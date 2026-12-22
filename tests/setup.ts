/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

export const modules = import.meta.glob("../convex/**/*.*s");

export const NOW = Date.parse("2026-03-10T12:00:00Z");
export const TODAY = "2026-03-10";

export function setup() {
  const t = convexTest(schema, modules);
  async function user(name: string, email: string) {
    const as = t.withIdentity({ subject: email, issuer: "https://clerk.test", name, email, emailVerified: true });
    const id = await as.mutation(api.users.store, {});
    return { as, id };
  }
  return { t, user };
}

export async function seed(s: ReturnType<typeof setup>) {
  const alice = await s.user("Alice Chen", "alice@example.com");
  const bob = await s.user("Bob Patel", "bob@example.com");
  const carol = await s.user("Carol Diaz", "carol@example.com");
  const drill = await alice.as.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V, two batteries. Keep it away from the rain.",
  });
  return { alice, bob, carol, drill };
}
