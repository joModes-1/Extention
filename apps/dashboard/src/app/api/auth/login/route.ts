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



    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    const upstream = await fetch(`${API_URL}/api/v1/auth/login`, {

      method: 'POST',

      headers: {

        'Content-Type': 'application/json'

      },

      body: JSON.stringify(body),

      signal: controller.signal

    });
    clearTimeout(timeoutId);



    const data = await upstream.json().catch(() => null);



    if (!upstream.ok) {

      return NextResponse.json(data ?? { success: false }, { status: upstream.status });

    }



    const accessToken: string | undefined = data?.data?.accessToken;

    const refreshToken: string | undefined = data?.data?.refreshToken;



    const res = NextResponse.json(data, { status: 200 });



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

    const message = typeof err?.message === 'string' ? err.message : 'Login failed';

    return NextResponse.json({ success: false, error: { message } }, { status: 500 });

  }

}

