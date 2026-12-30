import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Sends visitors without a session cookie to the sign-in page. This is only a
 * shortcut: every page and action still checks the session and permissions
 * on the server.
 */
export function proxy(request: NextRequest) {
  if (!getSessionCookie(request, { cookiePrefix: "mg" })) {
    const url = new URL("/sign-in", request.url);
    const next = request.nextUrl.pathname + request.nextUrl.search;
    if (next !== "/") url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Everything except sign-in, the token-protected Tally endpoint, the WhatsApp webhook, the health check and static files.
  matcher: ["/((?!sign-in|api/whatsapp|api/tally/sync$|api/care-engine$|api/health|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|robots.txt).*)"],
};
