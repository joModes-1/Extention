import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

async function forward(req: NextRequest, params: { path: string[] }): Promise<NextResponse> {
  if (!API_URL) {
    return NextResponse.json(
      { success: false, error: { message: 'Server misconfigured: missing API_URL (or NEXT_PUBLIC_API_URL) env var' } },
      { status: 500 }
    );
  }

  const accessToken = req.cookies.get('accessToken')?.value;
  if (!accessToken) {
    return NextResponse.json({ success: false, error: { message: 'Not authenticated' } }, { status: 401 });
  }

  const upstreamUrl = `${API_URL}/api/v1/${params.path.join('/')}${req.nextUrl.search}`;

  const headers = new Headers(req.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  headers.delete('cookie');
  headers.delete('host');

  const init: RequestInit = {
    method: req.method,
    headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.text()
  };

  const upstream = await fetch(upstreamUrl, init);

  const contentType = upstream.headers.get('content-type') || '';
  const resHeaders = new Headers();
  if (contentType) resHeaders.set('content-type', contentType);

  const body = await upstream.text();

  return new NextResponse(body, {
    status: upstream.status,
    headers: resHeaders
  });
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
