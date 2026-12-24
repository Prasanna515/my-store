// /sitemap.xml — every page Google should know about: home, categories that have
// products, every active product, and the info pages. Built live from Supabase,
// so new products appear automatically.
import { getSupabase } from '../lib/supabase.js';
import { siteUrl, isIndexable } from '../lib/seo.js';

export const prerender = false;

const STATIC_PAGES = ['/', '/faq', '/contact', '/shipping-refund', '/privacy-policy', '/terms'];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : undefined);

export async function GET({ url }) {
  const base = siteUrl(url);
  const urls = STATIC_PAGES.map((p) => ({ loc: base + p }));
  if (isIndexable()) {
    const supabase = getSupabase();
    const [{ data: cats }, { data: prods }] = await Promise.all([
      supabase.from('store_categories').select('id,slug,parent_id'),
      supabase.from('store_products').select('slug,category_id,image_url,updated_at').eq('active', true).order('id').limit(5000),
    ]);
    const counts = {};
    (prods || []).forEach((p) => (counts[p.category_id] = (counts[p.category_id] || 0) + 1));
    (cats || []).forEach((c) => {
      const n = (counts[c.id] || 0) + (cats || []).filter((k) => k.parent_id === c.id).reduce((a, k) => a + (counts[k.id] || 0), 0);
      if (n > 0) urls.push({ loc: `${base}/category/${c.slug}` });
    });
    (prods || []).forEach((p) => urls.push({ loc: `${base}/product/${p.slug}`, lastmod: day(p.updated_at), image: p.image_url }));
  }
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
    urls
      .map(
        (u) =>
          `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}` +
          `${u.image ? `<image:image><image:loc>${esc(u.image)}</image:loc></image:image>` : ''}</url>`
      )
      .join('\n') +
    '\n</urlset>\n';
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
