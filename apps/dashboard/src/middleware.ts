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
