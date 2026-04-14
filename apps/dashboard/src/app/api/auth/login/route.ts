import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    if (!API_URL) {
      return NextResponse.json(
        { success: false, error: { message: 'Server misconfigured: missing API_URL (or NEXT_PUBLIC_API_URL) env var' } },
        { status: 500 }   
      );
    }

    const body = await req.json();

    const upstream = await fetch(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    const responseText = await upstream.text();
    console.log('[Dashboard /api/auth/login] API raw response:', { status: upstream.status, body: responseText });

    let data = null;
    try {
      data = responseText ? JSON.parse(responseText) : null;
    } catch (e) {
      console.error('[Dashboard /api/auth/login] Failed to parse JSON:', e);
    }

    if (!upstream.ok) {
      return NextResponse.json(data ?? { success: false }, { status: upstream.status });
    }

    const accessToken: string | undefined = data?.data?.accessToken;
    const refreshToken: string | undefined = data?.data?.refreshToken;
    console.log('[Dashboard /api/auth/login] Tokens:', { accessToken: !!accessToken, refreshToken: !!refreshToken });

    // Build response with cookies
    const headers = new Headers();
    headers.set('Content-Type', 'application/json');

    if (accessToken) {
      headers.append('Set-Cookie', `accessToken=${accessToken}; HttpOnly; Path=/; Max-Age=3600; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    }
    if (refreshToken) {
      headers.append('Set-Cookie', `refreshToken=${refreshToken}; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    }

    return new NextResponse(JSON.stringify(data), { status: 200, headers });
  } catch (err: any) {
    const message = typeof err?.message === 'string' ? err.message : 'Login failed';
    return NextResponse.json({ success: false, error: { message } }, { status: 500 });
  }
}
