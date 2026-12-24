import { verifySessionValue, COOKIE } from '../../../lib/admin-auth.js';
import { getServiceSupabase } from '../../../lib/supabase.js';
import { importPartnerProducts } from '../../../lib/partner.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function POST({ request, cookies }) {
  try {
    const authed = await verifySessionValue(cookies.get(COOKIE)?.value);
    if (!authed) return json(401, { error: 'Not logged in.' });
    const body = await request.json();
    const db = getServiceSupabase();

    if (body.action === 'add') {
      const skus = [...new Set(String(body.skus || '').toUpperCase().split(/[\s,]+/).filter(Boolean))];
      if (!skus.length || skus.length > 10) return json(400, { error: 'Send 1 to 10 SKUs at a time.' });
      if (skus.some((s) => !/^[A-Z0-9-]{2,30}$/.test(s))) return json(400, { error: 'A SKU has letters, numbers and dashes only.' });
      const { data: cat } = await db.from('store_categories').select('id').eq('id', Number(body.category_id)).maybeSingle();
      if (!cat) return json(400, { error: 'Choose a category.' });
      return json(200, { results: await importPartnerProducts(db, skus, cat.id) });
    }
    if (body.action === 'active') {
      const { error } = await db.from('partner_products').update({ active: !!body.active, updated_at: new Date().toISOString() }).eq('id', Number(body.id));
      if (error) throw error;
      return json(200, { ok: true });
    }
    if (body.action === 'sync') {
      const { data, error } = await db.rpc('sync_partner_products');
      if (error) throw error;
      if (data < 0) return json(502, { error: 'The partner site could not be read completely. Old prices and stock were kept for the part that failed.' });
      return json(200, { changed: data });
    }
    return json(400, { error: 'Unknown action.' });
  } catch (e) {
    return json(500, { error: e?.message || 'Something went wrong.' });
  }
}
