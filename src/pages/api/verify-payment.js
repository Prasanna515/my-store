import { getServiceSupabase } from '../../lib/supabase.js';
import { settleOrder } from '../../lib/settle-order.js';
import { env as cfEnv } from 'cloudflare:workers';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

async function hmacSHA256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function POST({ request }) {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await request.json();
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return json(400, { error: 'Missing payment details.' });
    }

    const keySecret = (cfEnv.RAZORPAY_KEY_SECRET || '').trim();
    if (!keySecret) throw new Error('Razorpay is not configured (missing RAZORPAY_KEY_SECRET).');

    const expected = await hmacSHA256Hex(keySecret, `${razorpay_order_id}|${razorpay_payment_id}`);
    if (expected !== razorpay_signature) {
      return json(400, { error: 'Payment could not be verified. If money was deducted, it will be refunded automatically.' });
    }

    const supabase = getServiceSupabase();
    const { data: order, error } = await supabase.from('orders').select('*').eq('razorpay_order_id', razorpay_order_id).single();
    if (error || !order) return json(404, { error: 'Order not found.' });

    await settleOrder(supabase, order, razorpay_payment_id);

    return json(200, { order_number: order.order_number, track_token: order.track_token });
  } catch (e) {
    return json(500, { error: e?.message || 'Payment verification failed.' });
  }
}
