'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { clearAccessTokenCache } from '@/lib/auth/session';
import { decodeReturnTo } from '@/lib/auth/state';

export default function AuthCallbackClient() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const params = useParams();
  const locale = (params['locale'] as string) ?? 'en';
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const oauthError = searchParams.get('error');

    if (oauthError) {
      setError(searchParams.get('error_description') ?? oauthError);
      return;
    }

    if (!code) {
      setError('Missing authorization code');
      return;
    }

    const redirectUri = `${window.location.origin}/${locale}/auth/callback`;
    const fallback = `/${locale}/dashboard`;

    fetch('/api/auth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ code, redirectUri }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { description?: string; error?: string };
          throw new Error(body.description ?? body.error ?? `Token exchange failed (${res.status})`);
        }
        clearAccessTokenCache();
        const returnTo = decodeReturnTo(state, fallback);
        router.replace(returnTo);
      })
      .catch((err: Error) => {
        setError(err.message);
      });
  }, [searchParams, router, locale]);

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-8">
        <div className="max-w-md rounded-lg border border-red-200 bg-red-50 p-6 text-center dark:border-red-800 dark:bg-red-950">
          <h1 className="mb-2 text-lg font-semibold text-red-800 dark:text-red-200">Sign-in failed</h1>
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          <button
            type="button"
            className="mt-4 rounded bg-brand-600 px-4 py-2 text-sm text-white hover:bg-brand-700"
            onClick={() => router.replace(`/${locale}/dashboard`)}
          >
            Return to app
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <p className="text-sm text-gray-600 dark:text-gray-400">Signing you in…</p>
    </main>
  );
}
