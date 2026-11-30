import { getRequestConfig } from 'next-intl/server';
import { routing } from './routing';
import { mergeMessages } from './merge';
import appEn from './messages/en';
import appDe from './messages/de';
import appFr from './messages/fr';

type SupportedLocale = 'en' | 'de' | 'fr';

const messageLoaders: Record<SupportedLocale, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('@pwt-ms/i18n/locales/en'),
  de: () => import('@pwt-ms/i18n/locales/de'),
  fr: () => import('@pwt-ms/i18n/locales/fr'),
};

/**
 * App-owned messages (src/i18n/messages) layered over the shared package, so
 * app features can add namespaces without editing packages/i18n.
 */
const appMessages: Record<SupportedLocale, Record<string, unknown>> = {
  en: appEn,
  de: appDe,
  fr: appFr,
};

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;
  if (!locale || !routing.locales.includes(locale as SupportedLocale)) {
    locale = routing.defaultLocale;
  }

  const loader = messageLoaders[locale as SupportedLocale] ?? messageLoaders[routing.defaultLocale as SupportedLocale];
  const mod = await loader();
  // `@pwt-ms/i18n/locales/<l>` is CommonJS with a *named* export (`exports.en = {...}`), so
  // the interop default is `{ en: {...} }`, not the messages. Unwrap the locale key first;
  // without this every shared namespace (nav, migrationCenter, ...) is MISSING_MESSAGE.
  const raw = mod as unknown as Record<string, unknown> & { default?: Record<string, unknown> };
  const pick = (o: Record<string, unknown> | undefined) =>
    o && typeof o[locale as string] === 'object' ? (o[locale as string] as Record<string, unknown>) : undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseMessages = (pick(raw) ?? pick(raw.default) ?? raw.default ?? raw) as any;
  const overlay = appMessages[locale as SupportedLocale] ?? appMessages.en;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const messages = mergeMessages(baseMessages, overlay) as any;

  return {
    locale,
    messages,
  };
});
