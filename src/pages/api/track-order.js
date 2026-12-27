import { getServiceSupabase } from '../../lib/supabase.js';
import { trackingInfo } from '../../lib/couriers.js';
import { canInvoice } from '../../lib/invoice-rules.js';
import { canReview } from '../../lib/reviews.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

// Public, but deliberately narrow: a match requires knowing BOTH the exact
// order number AND the phone number on that order, so this can't be used to
// browse other people's orders. The link in our emails carries the order's random
// track_token instead, which works the same way without typing anything.
export async function GET({ url }) {
  const order_number = (url.searchParams.get('order_number') || '').trim();
  const phone = (url.searchParams.get('phone') || '').trim();
  const token = (url.searchParams.get('t') || '').trim();
  const byToken = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token);
  if (!byToken && (!order_number || !phone)) return json(400, { error: 'Enter both your order number and phone number.' });

  try {
    const supabase = getServiceSupabase();
    const query = supabase
      .from('orders')
      .select('order_number,order_status,payment_status,payment_method,courier,tracking_number,tracking_url,created_at,total');
    const { data, error } = await (byToken
      ? query.eq('track_token', token)
      : query.eq('order_number', order_number).eq('phone', phone)
    ).maybeSingle();
    if (error) throw error;
    if (!data) return json(404, { error: "No matching order found. Check your order number and phone number." });
    return json(200, { order: { ...data, tracking: trackingInfo(data), has_invoice: canInvoice(data), can_review: canReview(data) } });
  } catch (e) {
    return json(500, { error: e?.message || 'Something went wrong.' });
  }
}
