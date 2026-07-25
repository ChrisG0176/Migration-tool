import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

// 'unsafe-inline' (script-src and style-src) is required at runtime, not just
// in dev, and cannot be dropped without an architecture change:
//   - script-src: Next.js App Router injects its own RSC hydration payload as
//     inline <script>self.__next_f.push(...)</script> tags (confirmed via a
//     real `next build && next start` — see the served HTML). Removing
//     'unsafe-inline' here breaks hydration on every page. The supported fix
//     is a per-request nonce propagated through middleware (see
//     https://nextjs.org/docs/app/guides/content-security-policy), which is a
//     bigger, separate change (new middleware, nonce plumbing through every
//     layout) rather than a config tweak — left as a follow-up, not forced in.
//   - style-src: @xyflow/react (the topology canvas) positions nodes via an
//     inline `style={{ transform: ... }}` on each node element (its
//     documented rendering approach), which needs 'unsafe-inline' the same
//     way — there's no nonce mechanism for the `style` attribute in CSP3.
// 'unsafe-eval' (script-src) IS safely removable: grepped every file under
// `.next/static` after a production build and found zero `eval(`/`new
// Function(` call sites. It's only needed by Next's dev-mode webpack eval
// devtool (HMR), so it's included for development only.
const isDev = process.env.NODE_ENV !== 'production';
const ContentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join('; ');

const securityHeaders = [
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-XSS-Protection', value: '1; mode=block' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()' },
  { key: 'Content-Security-Policy', value: ContentSecurityPolicy },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
];

const nextConfig: NextConfig = {
  output: process.env.TAURI_BUILD === '1' ? 'export' : 'standalone',
  transpilePackages: ['@pwt-ms/i18n', '@pwt-ms/types'],
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },
  compress: true,
  poweredByHeader: false,
  reactStrictMode: true,
  eslint: {
    // Lint runs as a separate turbo stage; skip it during next build to avoid ESLint 9 API conflicts
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Type errors are caught by the separate tsc step in CI
    ignoreBuildErrors: false,
  },
};

export default withNextIntl(nextConfig);
