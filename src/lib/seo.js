// SEO helpers: canonical site URL, whether search engines may index this deployment,
// and structured-data (JSON-LD) builders shared by the layout, product and category pages.
//
// Two Cloudflare variables control indexing (set in wrangler.jsonc or the dashboard):
//   SITE_URL  – the final public address, e.g. https://roboelectrixx.in  (no trailing slash).
//               Empty = use whatever host the request came in on.
//   SEO_INDEX – "yes" lets Google index the site; anything else adds noindex to every page.
//               Keep it "no" while the shop only lives on *.workers.dev, so Google does not
//               index a temporary address (and a duplicate of Robo9's catalogue).
import { env as cfEnv } from 'cloudflare:workers';
import { BRAND } from './brand.js';

const clean = (v) => (typeof v === 'string' ? v.trim().replace(/^['"]|['"]$/g, '') : '');

export function siteUrl(url) {
  const fixed = clean(cfEnv?.SITE_URL).replace(/\/+$/, '');
  return fixed || url.origin;
}

export function isIndexable() {
  return clean(cfEnv?.SEO_INDEX).toLowerCase() === 'yes';
}

// Pages that must never be in Google: carts, accounts, admin, order pages.
const PRIVATE_PREFIXES = ['/admin', '/account', '/cart', '/checkout', '/order-confirmation', '/track-order', '/api'];
export const isPrivatePath = (path) => PRIVATE_PREFIXES.some((p) => path === p || path.startsWith(p + '/'));

export const abs = (base, path) => {
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;
  return base + (path.startsWith('/') ? path : '/' + path);
};

// Plain text, single line, cut at a word boundary.
export function snippet(text, max = 155) {
  const s = String(text || '').replace(/<[^>]+>/g, ' ').replace(/�/g, '•').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[\s,;:.–-]+$/, '') + '…';
}

// Whole sentences from text that fit in max characters (no mid-word "…" cut-offs).
export function fitSentences(text, max) {
  const s = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\uFFFD/g, '•').replace(/\s+/g, ' ').trim();
  if (!s || max < 20) return '';
  if (s.length <= max) return s;
  let out = '';
  for (const part of s.match(/[^.!?]+[.!?]+(\s|$)/g) || []) {
    if ((out + part).trim().length > max) break;
    out += part;
  }
  return out.trim();
}

export function organizationLd(base) {
  return {
    '@context': 'https://schema.org',
    '@type': 'OnlineStore',
    '@id': base + '/#org',
    name: BRAND.name,
    legalName: BRAND.legalName,
    url: base + '/',
    logo: base + '/logo.png',
    email: BRAND.email,
    telephone: BRAND.phone,
    vatID: BRAND.gstin,
    address: {
      '@type': 'PostalAddress',
      streetAddress: '26th Main Road, Marakkadai, Lakshmangudi',
      addressLocality: 'Tiruvarur',
      addressRegion: 'Tamil Nadu',
      postalCode: '614102',
      addressCountry: 'IN',
    },
  };
}

export function websiteLd(base) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': base + '/#website',
    name: BRAND.name,
    url: base + '/',
    publisher: { '@id': base + '/#org' },
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: base + '/?q={search_term_string}' },
      'query-input': 'required name=search_term_string',
    },
  };
}

export function breadcrumbLd(base, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: abs(base, it.path) })),
  };
}

export function productLd(base, p, { shippingRupees, categoryName, reviews } = {}) {
  const url = `${base}/product/${p.slug}`;
  const offer = {
    '@type': 'Offer',
    url,
    priceCurrency: 'INR',
    price: Number(p.selling_price).toFixed(2),
    availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    itemCondition: 'https://schema.org/NewCondition',
    seller: { '@type': 'Organization', name: BRAND.name, url: base + '/' },
    hasMerchantReturnPolicy: {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'IN',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 7,
      returnMethod: 'https://schema.org/ReturnByMail',
    },
  };
  if (shippingRupees != null) {
    offer.shippingDetails = {
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: Number(shippingRupees).toFixed(2), currency: 'INR' },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 2, unitCode: 'DAY' },
        transitTime: { '@type': 'QuantitativeValue', minValue: 3, maxValue: 7, unitCode: 'DAY' },
      },
    };
  }
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': url + '#product',
    name: p.name,
    url,
    sku: p.sku,
    description: snippet([p.short_description, p.specifications].filter(Boolean).join(' '), 500) || p.name,
    image: p.image_url ? [abs(base, p.image_url)] : undefined,
    brand: p.brand ? { '@type': 'Brand', name: p.brand } : undefined,
    category: categoryName || undefined,
    offers: offer,
  };
  // The same reviews the visitor sees on the page.
  if (reviews?.count) {
    ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: reviews.average, reviewCount: reviews.count };
    ld.review = reviews.list.slice(0, 5).map((r) => ({
      '@type': 'Review',
      author: { '@type': 'Person', name: r.reviewer_name },
      datePublished: r.created_at.slice(0, 10),
      reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 },
      reviewBody: r.comment || undefined,
    }));
  }
  return ld;
}

// JSON for a <script type="application/ld+json">; escapes "<" so product text can't close the tag.
export const ldJson = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');
