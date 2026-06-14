import { NextResponse, type NextRequest } from 'next/server';

// Use only the server-side API_URL — NEXT_PUBLIC_* vars are embedded in the client
// bundle by Next.js and must never be used for server-to-server calls (SEC-P0-16).
const API_URL = process.env.API_URL;

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    if (!API_URL) {
      return NextResponse.json(
        { success: false, error: { message: 'Server misconfigured: missing API_URL env var' } },
        { status: 500 }
      );
    }

    const body = await req.json();
    // Do NOT log user email — PII in server logs (SEC-P1-17).

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    const upstream = await fetch(`${API_URL}/api/v1/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    const responseText = await upstream.text();
    
    let data = null;
    try {
      data = responseText ? JSON.parse(responseText) : null;
    } catch {
      data = null;
    }

    if (!upstream.ok) {
      return NextResponse.json(data ?? { success: false }, { status: upstream.status });
    }

    const accessToken: string | undefined = data?.data?.accessToken;
    const refreshToken: string | undefined = data?.data?.refreshToken;

    const res = NextResponse.json(data, { status: 201 });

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

    return res;
  } catch (err: any) {
    console.error('Register error:', err?.message || err);
    return NextResponse.json({ success: false, error: { message: err?.message || 'Registration failed' } }, { status: 500 });
  }
}
