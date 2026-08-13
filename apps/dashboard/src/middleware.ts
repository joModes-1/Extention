import { NextResponse, type NextRequest } from 'next/server';

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Paddle appends ?_ptxn=<transaction id> to the account's "default payment
  // link", which is a single fixed URL configured in the Paddle dashboard — we
  // don't control its path, and it is commonly just the site root. Funnel any
  // stray _ptxn to the page that actually opens the Paddle.js checkout overlay,
  // so checkout works regardless of how that setting is configured.
  // /payment-callback also legitimately receives _ptxn (after payment) — leave it alone.
  const ptxn = req.nextUrl.searchParams.get('_ptxn');
  if (ptxn && pathname !== '/checkout' && pathname !== '/payment-callback') {
    const url = req.nextUrl.clone();
    url.pathname = '/checkout';
    return NextResponse.redirect(url);
  }

  // Public pages. The legal pages MUST stay here: payment providers (Paddle)
  // review them while logged out, and a login redirect reads as "missing policy".
  if (
    pathname === '/' ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/signup') ||
    pathname.startsWith('/register') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/docs') ||
    pathname.startsWith('/health') ||
    pathname.startsWith('/about') ||
    pathname.startsWith('/terms') ||
    pathname.startsWith('/privacy') ||
    pathname.startsWith('/refund-policy') ||
    // Belt-and-braces: the matcher above already skips these, but a favicon or crawler
    // file silently redirecting to /login is invisible until you notice a blue globe in
    // Google, so guard it here too.
    pathname.startsWith('/icon') ||
    pathname.startsWith('/apple-icon') ||
    pathname.startsWith('/opengraph-image') ||
    pathname.startsWith('/twitter-image') ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml'
  ) {
    return NextResponse.next();
  }

  const accessToken = req.cookies.get('accessToken')?.value;
  if (!accessToken) {
    const url = req.nextUrl.clone();
    // Preserve the query string, not just the path. /payment-callback carries the
    // provider's ?OrderTrackingId= / ?_ptxn= id — dropping it on an expired session
    // leaves a paid customer with no way to verify their payment.
    const returnTo = pathname + req.nextUrl.search;
    url.pathname = '/login';
    url.search = '';
    url.searchParams.set('next', returnTo);
    return NextResponse.redirect(url);
  }

  // Check admin access for /admin routes using the userRole cookie set at login.
  // Avoids a self-referential network call that can fail in production environments.
  if (pathname.startsWith('/admin')) {
    const userRole = req.cookies.get('userRole')?.value;
    if (userRole !== 'admin') {
      const url = req.nextUrl.clone();
      url.pathname = '/dashboard';
      url.searchParams.delete('next');
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

export const config = {
  // Icons and crawler files must never hit the auth redirect. Next serves `icon.tsx` at
  // /icon and `apple-icon.tsx` at /apple-icon — neither was excluded, so Googlebot asked
  // for /icon, got a 307 to /login, and fell back to the generic globe in search results.
  // robots/sitemap/manifest are excluded for the same reason: a crawler must be able to
  // fetch them without a session.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|opengraph-image|twitter-image|robots.txt|sitemap.xml|manifest.webmanifest|site.webmanifest).*)'
  ]
};
