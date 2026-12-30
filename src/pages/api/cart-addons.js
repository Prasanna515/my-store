import { getSupabase } from '../../lib/supabase.js';
import { pickAddons } from '../../lib/free-shipping.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

// GET /api/cart-addons?gap=52&ids=1,2 -> small own products that help the cart reach free shipping.
export async function GET({ url }) {
  try {
    const gap = Number(url.searchParams.get('gap'));
    if (!(gap > 0)) return json(200, { products: [] });
    const inCart = (url.searchParams.get('ids') || '').split(',').filter((id) => /^\d+$/.test(id));
    // `products` holds our own items only; partner items ship on their own and never count here.
    const { data, error } = await getSupabase()
      .from('products')
      .select('id,sku,slug,name,selling_price,image_url,stock,category_id')
      .eq('active', true);
    if (error) throw error;
    const products = pickAddons(data || [], { gap, inCart }).map((p) => ({
      product_id: p.id,
      sku: p.sku,
      slug: p.slug,
      name: p.name,
      price: Number(p.selling_price),
      image_url: p.image_url,
    }));
    return json(200, { products });
  } catch (e) {
    return json(500, { error: e?.message || 'Could not load suggestions.' });
  }
}
