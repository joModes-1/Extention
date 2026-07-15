import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    if (!API_URL) {
      console.error('[auth/login] API_URL is not set');
      return NextResponse.json(
        { success: false, error: { message: 'Server misconfigured: missing API_URL env var' } },
        { status: 500 }
      );
    }

    const body = await req.json();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    let upstream: Response;
    try {
      upstream = await fetch(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
    } catch (fetchErr: any) {
      clearTimeout(timeoutId);
      const isTimeout = fetchErr?.name === 'AbortError';
      const message = isTimeout
        ? 'Request to API server timed out'
        : `Cannot reach API server (${fetchErr?.message ?? 'connection refused'})`;
      console.error('[auth/login] fetch to upstream failed:', fetchErr?.message);
      return NextResponse.json({ success: false, error: { message } }, { status: 502 });
    }

    // Try to parse JSON; capture raw text on failure for diagnostics
    let data: any;
    let rawText: string | null = null;
    try {
      data = await upstream.json();
    } catch {
      try { rawText = await upstream.text(); } catch { /* ignore */ }
      console.error(
        `[auth/login] upstream returned non-JSON (status ${upstream.status}):`,
        rawText?.slice(0, 200)
      );
      return NextResponse.json(
        {
          success: false,
          error: {
            message: `API server returned an unexpected response (status ${upstream.status})`,
            ...(process.env.NODE_ENV === 'development' ? { raw: rawText?.slice(0, 200) } : {})
          }
        },
        { status: 502 }
      );
    }

    if (!upstream.ok) {
      return NextResponse.json(data ?? { success: false }, { status: upstream.status });
    }

    const accessToken: string | undefined = data?.data?.accessToken;
    const refreshToken: string | undefined = data?.data?.refreshToken;

    const res = NextResponse.json(data, { status: 200 });

    if (accessToken) {
      res.cookies.set('accessToken', accessToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60
      });
    }

    if (refreshToken) {
      res.cookies.set('refreshToken', refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 30
      });
    }

    const userRole: string | undefined = data?.data?.user?.role;
    if (userRole) {
      res.cookies.set('userRole', userRole, {
        httpOnly: false,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60
      });
    }

    return res;
  } catch (err: any) {
    const message = typeof err?.message === 'string' ? err.message : 'Login failed';
    console.error('[auth/login] unexpected error:', message);
    return NextResponse.json({ success: false, error: { message } }, { status: 500 });
  }
}
