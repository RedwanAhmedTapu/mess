import { NextResponse, type NextRequest } from "next/server";

/**
 * Edge-light gate: only redirects when there is NO session cookie.
 * Real verification (signature, expiry, revocation, email_verified, role) happens on the server in
 * the dashboard layout and in every API route — never trust this check alone.
 */
export function middleware(req: NextRequest) {
  if (!req.cookies.get("mess_session")?.value) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/meals/:path*", "/meal-board/:path*", "/meal-sheet/:path*", "/payments/:path*", "/bazar/:path*", "/pool/:path*", "/fund/:path*", "/expenses/:path*", "/members/:path*", "/profile/:path*", "/reports/:path*", "/history/:path*", "/settings/:path*"],
};
