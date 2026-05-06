import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    if (!API_URL) {
      return NextResponse.json(
        { success: false, error: { message: 'Server misconfigured: missing API_URL env var' } },
        { status: 500 }
      );
    }

    const body = await req.json();

    console.log('Register attempt:', { email: body.email, organization: body.organization });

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
    console.log('Upstream response:', upstream.status, responseText.substring(0, 200));
    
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
