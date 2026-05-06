import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    if (!API_URL) {
      return NextResponse.json({ success: false, error: { message: 'Server misconfigured' } }, { status: 500 });
    }

    const body = await req.json();

    const upstream = await fetch(`${API_URL}/api/v1/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    const data = await upstream.json().catch(() => null);
    return NextResponse.json(data ?? { success: false }, { status: upstream.status });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: { message: err?.message || 'Failed to resend' } }, { status: 500 });
  }
}
