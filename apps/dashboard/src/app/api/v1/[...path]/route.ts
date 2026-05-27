import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

async function callUpstream(
  url: string,
  method: string,
  headers: Headers,
  body: string | undefined
): Promise<Response> {
  return fetch(url, {
    method,
    headers,
    body
  });
}

async function forward(req: NextRequest, params: { path: string[] }): Promise<NextResponse> {
  if (!API_URL) {
    return NextResponse.json(
      { success: false, error: { message: 'Server misconfigured: missing API_URL (or NEXT_PUBLIC_API_URL) env var' } },
      { status: 500 }
    );
  }

  const cookieStore = cookies();
  const accessToken = cookieStore.get('accessToken')?.value || req.cookies.get('accessToken')?.value;

  if (!accessToken) {
    return NextResponse.json({ success: false, error: { message: 'Not authenticated' } }, { status: 401 });
  }

  const upstreamUrl = `${API_URL}/api/v1/${params.path.join('/')}${req.nextUrl.search}`;

  const headers = new Headers();
  const contentType = req.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);
  headers.set('Authorization', `Bearer ${accessToken}`);

  const bodyText = ['GET', 'HEAD'].includes(req.method) ? undefined : await req.text();

  let upstream = await callUpstream(upstreamUrl, req.method, headers, bodyText);

  // If 401, try refreshing the token once
  if (upstream.status === 401) {
    const refreshToken = cookieStore.get('refreshToken')?.value || req.cookies.get('refreshToken')?.value;
    if (refreshToken) {
      const refreshRes = await fetch(`${API_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken })
      });

      const refreshData = await refreshRes.json().catch(() => null);
      const newAccessToken: string | undefined = refreshData?.data?.accessToken;

      if (refreshRes.ok && newAccessToken) {
        headers.set('Authorization', `Bearer ${newAccessToken}`);
        upstream = await callUpstream(upstreamUrl, req.method, headers, bodyText);

        const upstreamContentType = upstream.headers.get('content-type') || '';
        const resHeaders = new Headers();
        if (upstreamContentType) resHeaders.set('content-type', upstreamContentType);

        const body = await upstream.text();
        const response = new NextResponse(body, { status: upstream.status, headers: resHeaders });
        response.cookies.set('accessToken', newAccessToken, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: 60 * 60
        });
        return response;
      }
    }
  }

  const upstreamContentType = upstream.headers.get('content-type') || '';
  const resHeaders = new Headers();
  if (upstreamContentType) resHeaders.set('content-type', upstreamContentType);

  const body = await upstream.text();
  return new NextResponse(body, { status: upstream.status, headers: resHeaders });
}

export async function GET(req: NextRequest, ctx: { params: { path: string[] } }) {
  return forward(req, ctx.params);
}

export async function POST(req: NextRequest, ctx: { params: { path: string[] } }) {
  return forward(req, ctx.params);
}

export async function PUT(req: NextRequest, ctx: { params: { path: string[] } }) {
  return forward(req, ctx.params);
}

export async function PATCH(req: NextRequest, ctx: { params: { path: string[] } }) {
  return forward(req, ctx.params);
}

export async function DELETE(req: NextRequest, ctx: { params: { path: string[] } }) {
  return forward(req, ctx.params);
}
