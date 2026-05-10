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
      // Call the API to verify user role
      const res = await fetch(`${req.nextUrl.origin}/api/auth/me`, {
        headers: {
          'Cookie': `accessToken=${accessToken}`
        }
      });
      
      if (!res.ok) {
        const url = req.nextUrl.clone();
        url.pathname = '/dashboard';
        url.searchParams.delete('next');
        return NextResponse.redirect(url);
      }
      
      const data = await res.json();
      const user = data?.data?.user || data?.data;
      
      if (user?.role !== 'admin') {
        // Non-admin trying to access admin - redirect to dashboard
        const url = req.nextUrl.clone();
        url.pathname = '/dashboard';
        url.searchParams.delete('next');
        return NextResponse.redirect(url);
      }
    } catch {
      // On error, redirect to dashboard for safety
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
