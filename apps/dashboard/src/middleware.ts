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
    pathname.startsWith('/refund-policy')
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
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)']
};
