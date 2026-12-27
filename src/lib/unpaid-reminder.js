// Orders that stopped before payment. Every run first asks Razorpay whether the money did arrive
// (the customer may have paid and closed the page before we heard about it). If it did, the order
// is completed; if not, the customer gets one reminder mail with a link to pay for the same order.
import { env as cfEnv } from 'cloudflare:workers';
import { BRAND } from './brand.js';
import { sendEmail } from './email.js';
import { settleOrder } from './settle-order.js';
import { siteOf, siteSender } from './tracking.js';

const MINUTE = 60 * 1000;
const CHECK_AFTER = 20 * MINUTE; // the customer may still be on the payment page
const REMIND_AFTER = 60 * MINUTE;
const LINK_LIFE = 7 * 24 * 60 * MINUTE; // no mail and no payment link after this

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rupees = (n) => '₹' + Number(n).toLocaleString('en-IN');
const ago = (ms) => new Date(Date.now() - ms).toISOString();

export const payLink = (order) => `${siteOf(order).url}/pay?t=${order.track_token}`;

export function reminderEmail(order, items) {
  const site = siteOf(order);
  return {
    subject: `Your order ${order.order_number} is waiting for payment`,
    html: `
  <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#1b1f24">
    <h2 style="color:#0b1f3a">Hi ${esc(order.customer_name)}, your order is not complete yet</h2>
    <p>You started order <b>${esc(order.order_number)}</b> on ${esc(site.name)}, but we have not received the payment. If you still want these items, you can pay now. Your delivery address is already saved.</p>
    <ul style="padding-left:20px">${items.map((i) => `<li>${esc(i.name)} × ${esc(i.quantity)}</li>`).join('')}</ul>
    <p><b>Total: ${rupees(order.total)}</b> (including shipping)</p>
    <p style="text-align:center;margin:22px 0"><a href="${esc(payLink(order))}" style="display:inline-block;background:#0b5ed7;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 26px;border-radius:8px">Complete my payment</a></p>
    <p style="font-size:14px">Items are not reserved until payment, so they can sell out.</p>
    <p style="font-size:14px">Was there a problem while paying? WhatsApp or call ${esc(BRAND.phone)} and we will help. If money left your account for this order, send us the payment details and we will check it.</p>
    <p style="color:#6b7280;font-size:13px">If you changed your mind, just ignore this mail. We send only one reminder for an order.</p>
    <p style="color:#6b7280;font-size:13px">— Team ${esc(site.name)}</p>
  </div>`,
  };
}

// Can every item still be sold at the price in the order?
async function itemsAvailable(supabase, items) {
  const ids = items.map((i) => i.partner_product_id ?? i.product_id);
  if (!ids.length || ids.some((id) => id == null)) return false;
  const { data, error } = await supabase.from('store_products').select('id,partner,active,stock,selling_price').in('id', ids);
  if (error) throw error;
  return items.every((i) => {
    const partner = i.partner_product_id != null;
    const p = data.find((d) => d.id === (i.partner_product_id ?? i.product_id) && d.partner === partner);
    if (!p || !p.active || p.stock < i.quantity) return false;
    // Partner items are sold at the partner's own price, so an old lower price would be a loss.
    return !partner || Number(p.selling_price) <= Number(i.unit_price);
  });
}

async function getItems(supabase, orderId) {
  const { data, error } = await supabase
    .from('order_items')
    .select('name,quantity,unit_price,product_id,partner_product_id')
    .eq('order_id', orderId);
  if (error) throw error;
  return data;
}

// For the /pay page. state: 'missing' | 'paid' | 'closed' | 'unavailable' | 'ok'
export async function getPayableOrder(supabase, token) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token || '')) return { state: 'missing' };
  const { data: order, error } = await supabase.from('orders').select('*').eq('track_token', token).maybeSingle();
  if (error) throw error;
  if (!order) return { state: 'missing' };
  if (order.payment_status === 'paid') return { state: 'paid', order };
  if (
    order.payment_status !== 'pending' ||
    order.order_status !== 'placed' ||
    !order.razorpay_order_id ||
    order.created_at < ago(LINK_LIFE)
  ) {
    return { state: 'closed', order };
  }
  const items = await getItems(supabase, order.id);
  return { state: (await itemsAvailable(supabase, items)) ? 'ok' : 'unavailable', order, items };
}

// 'paid' (with the payment id), 'processing' (money held, not captured yet) or 'unpaid'.
async function razorpayStatus(razorpayOrderId) {
  const auth = btoa(`${(cfEnv.RAZORPAY_KEY_ID || '').trim()}:${(cfEnv.RAZORPAY_KEY_SECRET || '').trim()}`);
  const res = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!res.ok) throw new Error(`Razorpay answered ${res.status}`);
  const payments = (await res.json()).items || [];
  const captured = payments.find((p) => p.status === 'captured');
  if (captured) return { state: 'paid', paymentId: captured.id };
  return { state: payments.some((p) => p.status === 'authorized') ? 'processing' : 'unpaid' };
}

// Someone who tried again has a newer order; only the newest one matters.
async function hasNewerOrder(supabase, order) {
  for (const field of ['email', 'phone']) {
    const { data, error } = await supabase
      .from('orders')
      .select('id')
      .eq(field, order[field])
      .gt('id', order.id)
      .neq('order_status', 'cancelled')
      .limit(1);
    if (error) throw error;
    if (data.length) return true;
  }
  return false;
}

async function remind(supabase, order) {
  if (await hasNewerOrder(supabase, order)) return 'newer_order';
  const items = await getItems(supabase, order.id);
  if (!(await itemsAvailable(supabase, items))) return 'unavailable';

  // Claim first, so two runs at the same moment cannot both send.
  const { data: claimed, error } = await supabase
    .from('orders')
    .update({ unpaid_reminder_at: new Date().toISOString() })
    .eq('id', order.id)
    .eq('payment_status', 'pending')
    .is('unpaid_reminder_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!claimed) return 'already_sent';

  const result = await sendEmail({ to: order.email, ...reminderEmail(order, items), from: siteSender(order) });
  if (result?.data) return 'sent';
  // Try again next time if our mail service was down, but not if it refused the address.
  const code = Number(result?.error?.statusCode);
  if (!code || code === 429 || code >= 500) {
    await supabase.from('orders').update({ unpaid_reminder_at: null }).eq('id', order.id);
  }
  return 'failed';
}

export async function checkUnpaidOrders(supabase, { site }) {
  const { data: orders, error } = await supabase
    .from('orders')
    .select('*')
    .eq('site', site)
    .eq('payment_status', 'pending')
    .eq('order_status', 'placed')
    .not('razorpay_order_id', 'is', null)
    .gt('created_at', ago(LINK_LIFE))
    .lt('created_at', ago(CHECK_AFTER))
    .order('created_at', { ascending: false })
    .limit(40);
  if (error) throw error;

  const summary = {};
  for (const order of orders) {
    let outcome;
    try {
      // If Razorpay cannot be asked, nothing is sent: never tell someone who paid that they did not.
      const payment = await razorpayStatus(order.razorpay_order_id);
      if (payment.state === 'paid') {
        await settleOrder(supabase, order, payment.paymentId);
        outcome = 'found_paid';
      } else if (payment.state === 'processing') outcome = 'processing';
      else if (order.unpaid_reminder_at) outcome = 'already_sent';
      else if (order.created_at > ago(REMIND_AFTER)) outcome = 'too_new';
      else outcome = await remind(supabase, order);
    } catch (e) {
      console.log(`Unpaid order ${order.order_number}:`, e?.message);
      outcome = 'error';
    }
    summary[outcome] = (summary[outcome] || 0) + 1;
  }
  return summary;
}
