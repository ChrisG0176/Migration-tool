import { NextRequest, NextResponse } from 'next/server';
import { getAppUrl, getKeycloakLogoutUrl, getKeycloakUrl } from '@/lib/auth/config';
import { clearAuthCookies } from '@/lib/auth/cookies';

interface LogoutRequestBody {
  locale?: string;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let locale = 'en';
  try {
    const body = (await req.json()) as LogoutRequestBody;
    if (body.locale) locale = body.locale;
  } catch {
    // default locale when body omitted
  }

  await clearAuthCookies();

  const origin = getAppUrl(req.nextUrl.origin);
  const postLogoutRedirectUri = `${origin}/${locale}/dashboard`;
  const logoutUrl = getKeycloakUrl() ? getKeycloakLogoutUrl(postLogoutRedirectUri) : postLogoutRedirectUri;

  return NextResponse.json({ ok: true, logoutUrl });
}
