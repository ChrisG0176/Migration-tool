import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { routing } from '@/i18n/routing';
import '@/app/globals.css';

export const metadata: Metadata = {
  title: { default: 'ProWinTech Migration Suite', template: '%s | ProWinTech Migration Suite' },
  description: 'MSP Migration & Infrastructure Workspace',
};

interface Props {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}

export default async function RootLayout({ children, params }: Props) {
  const { locale } = await params;

  if (!routing.locales.includes(locale as 'en' | 'de' | 'fr')) {
    notFound();
  }

  // Tells next-intl the active locale is already known from the (static)
  // route param, instead of negotiating it at request time via headers.
  // Required for static rendering (this layout's own generateStaticParams
  // below) - without it, every page under this layout fails to prerender
  // under `output: 'export'` with "couldn't be rendered statically because
  // it used `headers`" (confirmed live via the Tauri desktop build, which
  // uses static export). Safe in the standalone/dynamic build too - this is
  // next-intl's own documented API for this exact scenario, not gated
  // behind any Tauri-specific flag.
  setRequestLocale(locale);

  const messages = await getMessages();

  return (
    <html lang={locale} suppressHydrationWarning>
      <body>
        <NextIntlClientProvider messages={messages}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}
