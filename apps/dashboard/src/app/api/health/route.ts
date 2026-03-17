import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

export async function GET(req: NextRequest): Promise<NextResponse> {
  const accessToken = req.cookies.get('accessToken')?.value;

  const upstream = await fetch(`${API_URL}/api/v1/health`, {
    method: 'GET',
    headers: accessToken
      ? {
          Authorization: `Bearer ${accessToken}`
        }
      : undefined
  });

  const data = await upstream.json().catch(() => null);
  return NextResponse.json(data ?? { ok: upstream.ok }, { status: upstream.status });
}
