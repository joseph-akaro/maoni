import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Management plane only. Ingestion routes (/api/v1/*, /k, /s/*), webhooks and
// health never require a Clerk session (NFR-03).
const isDashboardRoute = createRouteMatcher(["/dashboard(.*)"]);

export default clerkMiddleware(
  async (auth, request) => {
    if (isDashboardRoute(request)) {
      await auth.protect();
    }
  },
  // Send signed-out visitors to our own pages, not Clerk's hosted Account Portal.
  { signInUrl: "/sign-in", signUpUrl: "/sign-up" },
);

export const config = {
  matcher: [
    // Skip Next internals, static files, and the ingestion/webhook/health APIs.
    "/((?!_next|api/v1|api/webhooks|api/health|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
  ],
};
