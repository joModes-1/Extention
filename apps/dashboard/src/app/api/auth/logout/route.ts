import { NextResponse } from 'next/server';

export async function POST(): Promise<NextResponse> {
  const res = NextResponse.json({ success: true });
  res.cookies.set('accessToken', '', { httpOnly: true, path: '/', maxAge: 0 });
  res.cookies.set('refreshToken', '', { httpOnly: true, path: '/', maxAge: 0 });
  res.cookies.set('userRole', '', { httpOnly: false, path: '/', maxAge: 0 });
  return res;
}
