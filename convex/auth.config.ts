import type { AuthConfig } from "convex/server";

// Convex validates Clerk-issued JWTs (template/integration named "convex").
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
