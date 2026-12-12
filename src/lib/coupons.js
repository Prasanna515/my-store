// Coupon codes live in the shared Supabase table `coupons` (code, percent_off,
// min_subtotal, valid_from, valid_until, active). Both ROBO9 and RoboElectrixx
// read the same table, so a code works on both sites.
// Only call these from server code: they need the service-role client.

export function normalizeCode(code) {
  return String(code ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

// Percentage off the product subtotal only (shipping is never discounted).
// Rounded down to whole rupees so we never give away more than the stated %.
export function couponDiscount(coupon, subtotal) {
  return Math.floor((Number(subtotal) * Number(coupon.percent_off)) / 100);
}

// Returns { coupon } when the code can be used now on this subtotal, else { error }.
export async function findValidCoupon(supabase, rawCode, subtotal) {
  const code = normalizeCode(rawCode);
  if (!code) return { error: 'Please enter a coupon code.' };
  const { data: coupon, error } = await supabase.from('coupons').select('*').eq('code', code).maybeSingle();
  if (error) throw error;
  const now = Date.now();
  if (!coupon || !coupon.active) return { error: `“${code}” is not a valid coupon code.` };
  if (now < new Date(coupon.valid_from).getTime()) return { error: `Coupon ${code} is not active yet.` };
  if (now > new Date(coupon.valid_until).getTime()) return { error: `Coupon ${code} has expired.` };
  if (subtotal != null && Number(subtotal) < Number(coupon.min_subtotal || 0)) {
    return { error: `Coupon ${code} needs a minimum order of ₹${coupon.min_subtotal}.` };
  }
  return { coupon };
}

// For the homepage banner: the coupon if it is live right now, else null. Never throws.
export async function liveCoupon(supabase, code) {
  try {
    const { coupon } = await findValidCoupon(supabase, code, null);
    return coupon || null;
  } catch {
    return null;
  }
}
