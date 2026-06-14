import { NextResponse, type NextRequest } from 'next/server';

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname === '/' || pathname.startsWith('/login') || pathname.startsWith('/signup') || pathname.startsWith('/register') || pathname.startsWith('/api') || pathname.startsWith('/docs') || pathname.startsWith('/health') || pathname.startsWith('/about')) {
    return NextResponse.next();
  }

  const accessToken = req.cookies.get('accessToken')?.value;
  if (!accessToken) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }

  // Check admin access for /admin routes
  if (pathname.startsWith('/admin')) {
    try {
      const refreshToken = req.cookies.get('refreshToken')?.value;
      const cookieHeader = [
        `accessToken=${accessToken}`,
        refreshToken ? `refreshToken=${refreshToken}` : ''
      ].filter(Boolean).join('; ');

      const res = await fetch(`${req.nextUrl.origin}/api/auth/me`, {
        headers: { 'Cookie': cookieHeader }
      });

      if (!res.ok) {
        // Auth check failed — redirect to login, not dashboard.
        // Sending an unauthenticated user to /dashboard lets stale cookie holders
        // past this middleware into a partially-rendered shell (SEC-P1-04).
        const url = req.nextUrl.clone();
        url.pathname = '/login';
        url.searchParams.set('next', pathname);
        return NextResponse.redirect(url);
      }

      const data = await res.json();
      const user = data?.data?.user || data?.data;

      if (user?.role !== 'admin') {
        const url = req.nextUrl.clone();
        url.pathname = '/dashboard';
        url.searchParams.delete('next');
        return NextResponse.redirect(url);
      }

      // Propagate any refreshed token cookie back to the browser
      const nextRes = NextResponse.next();
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) {
        nextRes.headers.set('set-cookie', setCookie);
      }
      return nextRes;
    } catch {
      // Network or parse error — redirect to login so the user can re-authenticate.
      const url = req.nextUrl.clone();
      url.pathname = '/login';
      url.searchParams.set('next', pathname);
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)']
};
