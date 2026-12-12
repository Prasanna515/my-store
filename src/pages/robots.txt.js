// /robots.txt — keeps crawlers out of carts, accounts, admin and the API, and points them at the sitemap.
// Indexing itself is controlled per page by the robots meta tag (see src/lib/seo.js, SEO_INDEX).
import { siteUrl } from '../lib/seo.js';

export const prerender = false;

export function GET({ url }) {
  const base = siteUrl(url);
  const body = [
    'User-agent: *',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /account',
    'Disallow: /cart',
    'Disallow: /checkout',
    'Disallow: /order-confirmation',
    'Allow: /',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
}
