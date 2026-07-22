import { NextResponse } from 'next/server';
import { refreshTokensFromCookie } from '@/lib/auth/refresh-server';

export async function POST(): Promise<NextResponse> {
  const session = await refreshTokensFromCookie();

  if (!session) {
    return NextResponse.json({ error: 'refresh_failed' }, { status: 401 });
  }

  return NextResponse.json(session);
}
