// Adds partner (dropship) products to Robo9 from the partner's public product list.
// Daily price and stock updates run in the database: sync_partner_products().
const LIST_URL = 'https://zbotic.in/wp-json/wc/store/v1/products';
const BUCKET = 'product-images';
const HEADERS = { 'User-Agent': 'stock-sync/1.0' };
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', deg: '°', times: '×', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', micro: 'µ', plusmn: '±', omega: 'Ω' };
export const decode = (s) =>
  String(s ?? '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, hex, dec, name) =>
    hex || dec ? String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)) : ENTITIES[name.toLowerCase()] ?? m
  );

export function plainText(html) {
  return decode(
    String(html ?? '')
      .replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, '')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/t[dh]>\s*<t[dh][^>]*>/gi, ': ')
      .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|tr|ul|ol|table)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && l !== '•')
    .join('\n');
}

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');

// The list gives only the price with GST. Their prices before GST are whole rupees, which tells 5% from 18%.
export function guessGst(price) {
  const whole = (rate) => Math.abs(price / (1 + rate / 100) - Math.round(price / (1 + rate / 100))) < 0.006;
  return whole(5) && !whole(18) ? 5 : 18;
}

export function toRow(p, categoryId) {
  const name = plainText(p.name).replace(/\s+/g, ' ');
  const price = Number(p.prices?.price) / 10 ** (p.prices?.currency_minor_unit ?? 2);
  if (!name || !(price > 0)) throw new Error('no name or price');
  if (p.type !== 'simple') throw new Error('has options (size, colour), which are not supported');
  const full = plainText(p.description);
  const short = plainText(p.short_description).replace(/\n/g, ' ') || full.split('\n')[0] || '';
  const brand = decode(p.brands?.[0]?.name || '');
  const canBuy = p.is_in_stock && p.is_purchasable && !p.is_on_backorder;
  return {
    sku: p.sku,
    supplier_url: p.permalink,
    name,
    slug: `${slugify(name)}-${p.sku.toLowerCase()}`,
    category_id: categoryId,
    brand: /^generic$/i.test(brand) ? null : brand || null,
    selling_price: price,
    gst_rate: guessGst(price),
    stock: canBuy ? Math.min(Math.max(Number(p.add_to_cart?.maximum ?? 1), 0), 20) : 0,
    short_description: short.slice(0, 600) || null,
    specifications: full.slice(0, 4000) || null,
  };
}

async function copyPicture(db, sku, src, fetchFn) {
  if (!src) throw new Error('no picture');
  const res = await fetchFn(src, { headers: HEADERS });
  const type = (res.headers.get('content-type') || '').split(';')[0];
  if (!res.ok || !EXT[type]) throw new Error(`picture not usable (${res.status} ${type})`);
  const path = `${sku}.${EXT[type]}`;
  const { error } = await db.storage.from(BUCKET).upload(path, await res.arrayBuffer(), { contentType: type, upsert: true });
  if (error) throw error;
  return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

// Adds new SKUs. Ones already listed are left as they are. Returns one result line per SKU.
export async function importPartnerProducts(db, skus, categoryId, fetchFn = (...a) => fetch(...a)) {
  const { data: have, error } = await db.from('partner_products').select('sku').in('sku', skus);
  if (error) throw error;
  const known = new Set((have || []).map((r) => r.sku));
  const wanted = skus.filter((s) => !known.has(s));
  const results = [...known].map((s) => `${s}: already listed`);
  if (!wanted.length) return results;

  const res = await fetchFn(`${LIST_URL}?per_page=100&sku=${wanted.map(encodeURIComponent).join(',')}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`The partner site answered with error ${res.status}. Nothing was added.`);
  const list = await res.json();
  for (const sku of wanted) {
    const p = list.find((x) => x.sku === sku);
    if (!p) { results.push(`${sku}: not found on the partner site`); continue; }
    try {
      const row = toRow(p, categoryId);
      let note = '';
      try { row.image_url = await copyPicture(db, sku, p.images?.[0]?.src, fetchFn); } catch (e) { note = `, but ${e.message}`; }
      const { error: insErr } = await db.from('partner_products').insert(row);
      if (insErr) throw insErr;
      results.push(`${sku}: added${note}`);
    } catch (e) {
      results.push(`${sku}: not added, ${e.message}`);
    }
  }
  return results;
}

// Message to forward to the partner for the items they ship, or '' when the order has none.
export function partnerMessage(order, items) {
  const theirs = (items || []).filter((i) => i.partner_product_id);
  if (!theirs.length) return '';
  return [
    `Dropship order ${order.order_number}`,
    ...theirs.map((i) => `${i.sku} x ${i.quantity} - ${i.name}`),
    '',
    'Ship to:',
    order.customer_name,
    order.address_line,
    `${order.city}, ${order.state} - ${order.pincode}`,
    `Phone: ${order.phone}`,
    '',
    'Please confirm stock, reselling price and shipping. Plain packing, no invoice inside.',
  ].join('\n');
}
