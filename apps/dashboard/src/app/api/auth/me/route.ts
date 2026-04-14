import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL;

export async function GET(req: NextRequest): Promise<NextResponse> {
  const accessToken = req.cookies.get('accessToken')?.value;
  const allCookies = req.cookies.getAll();
  console.log('[Dashboard /api/auth/me] Cookies received:', allCookies.map(c => c.name));
  console.log('[Dashboard /api/auth/me] accessToken exists:', !!accessToken);

  if (!accessToken) {
    return NextResponse.json({ success: false, error: { message: 'Not authenticated' } }, { status: 401 });
  }

  const callMe = async (token: string) => {
    return fetch(`${API_URL}/api/v1/auth/me`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
  };

  let upstream = await callMe(accessToken);

  // If access token expired, try refresh once
  if (upstream.status === 401) {
    const refreshToken = req.cookies.get('refreshToken')?.value;
    if (refreshToken) {
      const refreshRes = await fetch(`${API_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ refreshToken })
      });

      const refreshData = await refreshRes.json().catch(() => null);
      const newAccessToken: string | undefined = refreshData?.data?.accessToken;

      if (refreshRes.ok && newAccessToken) {
        upstream = await callMe(newAccessToken);
        const data = await upstream.json().catch(() => null);
        const res = NextResponse.json(data ?? { success: upstream.ok }, { status: upstream.status });
        res.cookies.set('accessToken', newAccessToken, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: 60 * 60
        });
        return res;
      }
    }
  }

  const data = await upstream.json().catch(() => null);
  return NextResponse.json(data ?? { success: upstream.ok }, { status: upstream.status });
}
