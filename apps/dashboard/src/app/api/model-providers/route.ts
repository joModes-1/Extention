import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

async function refreshAccessToken(req: NextRequest): Promise<string | null> {
  const refreshToken = req.cookies.get('refreshToken')?.value;
  if (!refreshToken) return null;

  const upstream = await fetch(`${API_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ refreshToken })
  });

  const data = await upstream.json().catch(() => null);
  const accessToken: string | undefined = data?.data?.accessToken;
  return upstream.ok && accessToken ? accessToken : null;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const accessToken = req.cookies.get('accessToken')?.value;
  if (!accessToken) {
    return NextResponse.json({ success: false, error: { message: 'Not authenticated' } }, { status: 401 });
  }

  const callUpstream = async (token: string) => {
    return fetch(`${API_URL}/api/v1/model-providers`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
  };

  let upstream = await callUpstream(accessToken);

  if (upstream.status === 401) {
    const newToken = await refreshAccessToken(req);
    if (newToken) {
      upstream = await callUpstream(newToken);
      const data = await upstream.json().catch(() => null);
      const res = NextResponse.json(
        data ?? { success: false, error: { message: 'Upstream returned an invalid response' } },
        { status: upstream.status }
      );
      res.cookies.set('accessToken', newToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60
      });
      return res;
    }
  }

  const data = await upstream.json().catch(() => null);
  return NextResponse.json(
    data ?? { success: false, error: { message: 'Upstream returned an invalid response' } },
    { status: upstream.status }
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const accessToken = req.cookies.get('accessToken')?.value;
    if (!accessToken) {
      return NextResponse.json({ success: false, error: { message: 'Not authenticated' } }, { status: 401 });
    }

    const body = await req.json();

    const callUpstream = async (token: string) => {
      return fetch(`${API_URL}/api/v1/model-providers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(body)
      });
    };

    let upstream = await callUpstream(accessToken);
    if (upstream.status === 401) {
      const newToken = await refreshAccessToken(req);
      if (newToken) {
        upstream = await callUpstream(newToken);
        const data = await upstream.json().catch(() => null);
        const res = NextResponse.json(
          data ?? { success: false, error: { message: 'Upstream returned an invalid response' } },
          { status: upstream.status }
        );
        res.cookies.set('accessToken', newToken, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: 60 * 60
        });
        return res;
      }
    }

    const data = await upstream.json().catch(() => null);
    return NextResponse.json(
      data ?? { success: false, error: { message: 'Upstream returned an invalid response' } },
      { status: upstream.status }
    );
  } catch {
    return NextResponse.json({ success: false, error: { message: 'Failed to create provider' } }, { status: 500 });
  }
}
