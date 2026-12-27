import { verifySessionValue, COOKIE } from '../../../lib/admin-auth.js';
import { getServiceSupabase } from '../../../lib/supabase.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

// Shows or hides one review.
export async function POST({ request, cookies }) {
  try {
    const authed = await verifySessionValue(cookies.get(COOKIE)?.value);
    if (!authed) return json(401, { error: 'Not logged in.' });
    const { id, status } = await request.json();
    if (!id || !['published', 'hidden'].includes(status)) return json(400, { error: 'Missing id or status.' });
    const { data, error } = await getServiceSupabase().from('product_reviews').update({ status }).eq('id', id).select('id');
    if (error) throw error;
    if (!data.length) return json(404, { error: 'Review not found.' });
    return json(200, { ok: true });
  } catch (e) {
    return json(500, { error: e?.message || 'Failed to update the review.' });
  }
}
