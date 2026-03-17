import { NextResponse, type NextRequest } from 'next/server';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const accessToken = req.cookies.get('accessToken')?.value;
    if (!accessToken) {
      return NextResponse.json({ success: false, error: { message: 'Not authenticated' } }, { status: 401 });
    }

    const body = await req.json();

    const upstream = await fetch(`${API_URL}/api/v1/auth/preferences/notifications`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify(body)
    });

    const data = await upstream.json().catch(() => null);
    return NextResponse.json(data ?? { success: upstream.ok }, { status: upstream.status });
  } catch {
    return NextResponse.json({ success: false, error: { message: 'Failed to update preferences' } }, { status: 500 });
  }
}
