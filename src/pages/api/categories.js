import { getSupabase } from '../../lib/supabase.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function GET() {
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase.from('store_categories').select('*').order('sort_order');
    if (error) throw error;
    // Partner categories (ids above 1000) stay out of the menu until they have products.
    const { data: used, error: usedErr } = await supabase.from('store_products').select('category_id').eq('partner', true);
    if (usedErr) throw usedErr;
    const live = new Set(used.map((p) => p.category_id));
    const cats = (data || []).filter((c) => c.id < 1000 || live.has(c.id) || data.some((k) => k.parent_id === c.id && live.has(k.id)));

    const parents = cats.filter((c) => !c.parent_id);
    const children = {};
    cats.forEach((c) => {
      if (c.parent_id) {
        if (!children[c.parent_id]) children[c.parent_id] = [];
        children[c.parent_id].push(c);
      }
    });

    return json(200, { parents, children });
  } catch (e) {
    return json(500, { error: e?.message || 'Failed to load categories.' });
  }
}
