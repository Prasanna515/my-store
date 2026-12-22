import { verifySessionValue, COOKIE } from '../../../lib/admin-auth.js';
import { getServiceSupabase } from '../../../lib/supabase.js';
import { saveTracking } from '../../../lib/tracking.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function POST({ request, cookies }) {
  try {
    const authed = await verifySessionValue(cookies.get(COOKIE)?.value);
    if (!authed) return json(401, { error: 'Not logged in.' });

    const { order_id, order_status, courier, tracking_number } = await request.json();
    if (!order_id || !order_status) return json(400, { error: 'Missing order_id or order_status.' });

    const supabase = getServiceSupabase();
    const { data: order, error: fetchErr } = await supabase.from('orders').select('*').eq('id', order_id).single();
    if (fetchErr || !order) return json(404, { error: 'Order not found.' });

    // Put stock back if an order that had already reserved/deducted it is now cancelled or returned.
    if (['cancelled', 'returned'].includes(order_status) && order.stock_deducted) {
      const { error: restoreErr } = await supabase.rpc('restore_order_stock', { p_order_id: order_id });
      if (restoreErr) throw restoreErr;
    }

    const changes = { order_status, courier, tracking_number };
    if (order_status === 'delivered' && order.payment_method === 'cod') changes.payment_status = 'cod_collected';

    // Saves, then emails the customer their tracking details when there is something new to tell.
    const { order: saved, email } = await saveTracking(supabase, order, changes);
    return json(200, { ok: true, email, email_to: saved.email, courier: saved.courier, tracking_number: saved.tracking_number });
  } catch (e) {
    return json(500, { error: e?.message || 'Failed to update order.' });
  }
}
