import { getRequestConfig } from 'next-intl/server';
import { routing } from './routing';

type SupportedLocale = 'en' | 'de' | 'fr';

const messageLoaders: Record<SupportedLocale, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('@pwt-ms/i18n/locales/en'),
  de: () => import('@pwt-ms/i18n/locales/de'),
  fr: () => import('@pwt-ms/i18n/locales/fr'),
};

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;
  if (!locale || !routing.locales.includes(locale as SupportedLocale)) {
    locale = routing.defaultLocale;
  }

  const loader = messageLoaders[locale as SupportedLocale] ?? messageLoaders[routing.defaultLocale as SupportedLocale];
  const mod = await loader();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const messages = (mod.default ?? mod) as any;

  return {
    locale,
    messages,
  };
});
