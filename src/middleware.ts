import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// The dashboard requires sign-in. (Convex still re-checks identity and role on
// every call; this only keeps signed-out visitors on the public page.)
const isProtected = createRouteMatcher(["/app(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isProtected(req)) await auth.protect();
});

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)", "/(api|trpc)(.*)"],
};
