import { verifySessionValue, COOKIE } from '../../../lib/admin-auth.js';
import { getServiceSupabase } from '../../../lib/supabase.js';
import { slugify } from '../../../lib/partner.js';

export const prerender = false;

const BUCKET = 'product-images';
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

class InputError extends Error {}
const price = (v) => {
  const n = Math.round(Number(v) * 100) / 100;
  if (!(n > 0)) throw new InputError('Enter a price above 0.');
  return n;
};
const stock = (v) => {
  const n = Number(v);
  if (String(v ?? '').trim() === '' || !Number.isInteger(n) || n < 0) throw new InputError('Enter the stock as a whole number, 0 or more.');
  return n;
};

export async function POST({ request, cookies }) {
  try {
    const authed = await verifySessionValue(cookies.get(COOKIE)?.value);
    if (!authed) return json(401, { error: 'Not logged in.' });
    const db = getServiceSupabase();
    const now = new Date().toISOString();

    // Add a product, or replace the details of the one with the same SKU.
    if ((request.headers.get('content-type') || '').includes('multipart/form-data')) {
      const f = await request.formData();
      const text = (k) => String(f.get(k) || '').trim();
      const sku = text('sku').toUpperCase();
      if (!/^[A-Z0-9-]{2,30}$/.test(sku)) throw new InputError('Enter the Zbotic SKU, e.g. AI0193.');
      if (!text('name')) throw new InputError('Enter the product name.');
      const url = text('supplier_url');
      if (url && !/^https:\/\/zbotic\.in\//.test(url)) throw new InputError('The link must start with https://zbotic.in/');
      const { data: cat } = await db.from('store_categories').select('id').eq('id', Number(text('category_id'))).maybeSingle();
      if (!cat) throw new InputError('Choose a category.');
      const row = {
        sku, name: text('name'), category_id: cat.id, supplier_url: url || null, brand: text('brand') || null,
        selling_price: price(text('selling_price')), stock: stock(text('stock')), gst_rate: Number(text('gst_rate')),
        short_description: text('short_description') || null, specifications: text('specifications') || null,
        checked_at: now, updated_at: now,
      };
      const pic = f.get('picture');
      if (pic && pic.size) {
        if (!EXT[pic.type]) throw new InputError('The picture must be a JPG, PNG or WebP file.');
        const path = `${sku}.${EXT[pic.type]}`;
        const { error: upErr } = await db.storage.from(BUCKET).upload(path, await pic.arrayBuffer(), { contentType: pic.type, upsert: true });
        if (upErr) throw upErr;
        row.image_url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      }
      const { data: old } = await db.from('partner_products').select('id').eq('sku', sku).maybeSingle();
      const { error } = old
        ? await db.from('partner_products').update(row).eq('id', old.id) // the web address stays the same
        : await db.from('partner_products').insert({ ...row, slug: `${slugify(row.name)}-${sku.toLowerCase()}` });
      if (error) throw error;
      return json(200, { saved: old ? 'updated' : 'added' });
    }

    const body = await request.json();
    // Daily check: every row sent counts as checked today.
    if (body.action === 'check') {
      const rows = (body.rows || []).map((r) => {
        try {
          return { id: Number(r.id), selling_price: price(r.price), stock: stock(r.stock), active: !!r.active };
        } catch (e) {
          throw new InputError(`${r.sku}: ${e.message}`);
        }
      });
      const { data: old, error } = await db.from('partner_products').select('id,selling_price,stock,active').in('id', rows.map((r) => r.id));
      if (error) throw error;
      for (const { id, ...r } of rows) {
        const o = old.find((x) => x.id === id);
        if (!o) continue;
        const changed = Number(o.selling_price) !== r.selling_price || o.stock !== r.stock || o.active !== r.active;
        const { error: upErr } = await db.from('partner_products').update({ ...r, checked_at: now, ...(changed ? { updated_at: now } : {}) }).eq('id', id);
        if (upErr) throw upErr;
      }
      return json(200, { checked: rows.length });
    }
    return json(400, { error: 'Unknown action.' });
  } catch (e) {
    return json(e instanceof InputError ? 400 : 500, { error: e?.message || 'Something went wrong.' });
  }
}
