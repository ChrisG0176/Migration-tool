import { Suspense } from 'react';
import AuthCallbackClient from './AuthCallbackClient';

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center p-8">
          <p className="text-sm text-gray-600 dark:text-gray-400">Signing you in…</p>
        </main>
      }
    >
      <AuthCallbackClient />
    </Suspense>
  );
}
