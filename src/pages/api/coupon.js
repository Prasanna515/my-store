import { getServiceSupabase } from '../../lib/supabase.js';
import { findValidCoupon, couponDiscount } from '../../lib/coupons.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

// Checks a coupon for the checkout page preview. The real discount is worked out
// again in /api/checkout from database prices, so nothing here is trusted later.
export async function POST({ request }) {
  try {
    const { code, subtotal, partner_only } = (await request.json()) || {};
    if (partner_only) return json(400, { error: 'Coupons cannot be used on partner warehouse items.' });
    const sub = Math.max(0, Number(subtotal) || 0);
    const { coupon, error } = await findValidCoupon(getServiceSupabase(), code, sub);
    if (error) return json(400, { error });
    return json(200, { code: coupon.code, percent_off: Number(coupon.percent_off), discount: couponDiscount(coupon, sub) });
  } catch (e) {
    return json(500, { error: 'Could not check the coupon right now. Please try again.' });
  }
}
