// The mail that asks for a review, once per order, two days after it is marked delivered.
// Run by the timer (src/lib/jobs.js).
import { BRAND } from './brand.js';
import { sendEmail } from './email.js';
import { reviewItems } from './reviews.js';
import { esc, siteOf, siteSender } from './tracking.js';

const DAY = 24 * 60 * 60 * 1000;
const WAIT_DAYS = 2; // time to try the part
const GIVE_UP_DAYS = 14; // an address that keeps failing, or an old order: stop asking

export const reviewLink = (order) => `${siteOf(order).url}/review?t=${order.track_token}`;

export function reviewEmail(order, items) {
  return {
    subject: `How is your ${items.length === 1 ? items[0].name : 'order'}? (${order.order_number})`,
    html: `
  <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#1b1f24">
    <h2 style="color:#0b1f3a">How did it work for you, ${esc(order.customer_name)}?</h2>
    <p>Your order <b>${esc(order.order_number)}</b> was delivered. Please tell other makers and students what you think of:</p>
    <ul style="padding-left:20px">${items.map((i) => `<li>${esc(i.name)}</li>`).join('')}</ul>
    <p style="text-align:center;margin:22px 0"><a href="${esc(reviewLink(order))}" style="display:inline-block;background:#0b5ed7;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 26px;border-radius:8px">Write a review</a></p>
    <p style="font-size:14px">It takes a minute and needs no login. Good or bad, your honest opinion helps.</p>
    <p style="font-size:14px">Something wrong with the item? WhatsApp or call ${esc(BRAND.phone)} and we will help.</p>
    <p style="color:#6b7280;font-size:13px">We ask only once for each order. The link is for you, so please do not share it.</p>
    <p style="color:#6b7280;font-size:13px">— Team ${esc(siteOf(order).name)}</p>
  </div>`,
  };
}

export async function sendReviewRequests(supabase, { site }) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()));
  if (hour < 9 || hour >= 20) return { skipped: 'night' };

  const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
  const { data: orders, error } = await supabase
    .from('orders')
    .select('*')
    .eq('site', site)
    .eq('order_status', 'delivered')
    .in('payment_status', ['paid', 'cod_collected'])
    .is('review_email_at', null)
    .lte('delivered_at', ago(WAIT_DAYS))
    .gte('delivered_at', ago(GIVE_UP_DAYS))
    .order('delivered_at')
    .limit(10);
  if (error) throw error;

  const result = { sent: 0, failed: 0 };
  for (const order of orders) {
    const items = await reviewItems(supabase, order.id);
    if (!items.length) continue; // only partner items

    // Claimed before mailing, so two runs at once cannot both send it.
    const { data: claimed, error: claimErr } = await supabase
      .from('orders')
      .update({ review_email_at: new Date().toISOString() })
      .eq('id', order.id)
      .eq('order_status', 'delivered')
      .is('review_email_at', null)
      .select('id');
    if (claimErr) throw claimErr;
    if (!claimed.length) continue;

    const sent = await sendEmail({ to: order.email, from: siteSender(order), ...reviewEmail(order, items) });
    if (sent?.data) result.sent++;
    else {
      result.failed++;
      await supabase.from('orders').update({ review_email_at: null }).eq('id', order.id);
    }
  }
  return result;
}
