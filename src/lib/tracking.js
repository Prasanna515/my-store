// Saves courier + tracking details on an order and emails them to the customer.
// Used by the admin page; a courier integration can call saveTracking() after it gets an AWB.
import { env as cfEnv } from 'cloudflare:workers';
import { BRAND } from './brand.js';
import { cleanTracking, trackingInfo } from './couriers.js';
import { canInvoice } from './invoice-rules.js';
import { sendEmail } from './email.js';

// Both shops share one orders table, so either admin page can ship the other shop's
// order. orders.site says where it was placed, and the email carries that shop's name.
const SITES = {
  roboelectrixx: { key: 'roboelectrixx', name: 'RoboElectrixx', url: 'https://roboelectrixx.in' },
  robo9: { key: 'robo9', name: 'ROBO9', url: 'https://robo9.in' },
};
export const siteOf = (order) => SITES[order.site] || SITES[BRAND.key];

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Private link to one order's status page; the random token stands in for order number + phone.
export function orderTrackLink(order) {
  return `${siteOf(order).url}/track-order` + (order.track_token ? `?t=${order.track_token}` : '');
}

// Downloads the invoice PDF; '' while the order has none.
export function orderInvoiceLink(order) {
  return order.track_token && canInvoice(order) ? `${siteOf(order).url}/invoice?t=${order.track_token}` : '';
}

// "Shop name <orders@...>" for the shop where the order was placed.
export function siteSender(order) {
  const address = (cfEnv.RESEND_FROM_EMAIL || '').match(/[^\s<>]+@[^\s<>]+/)?.[0];
  return address ? `${siteOf(order).name} <${address}>` : undefined;
}

export function invoiceEmail(order) {
  const site = siteOf(order);
  return {
    subject: `Invoice — ${order.order_number}`,
    html: `
  <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#1b1f24">
    <h2 style="color:#0b1f3a">Your invoice is ready, ${esc(order.customer_name)}</h2>
    <p>Here is the GST invoice for order <b>${esc(order.order_number)}</b>.</p>
    <p style="text-align:center;margin:22px 0"><a href="${esc(orderInvoiceLink(order))}" style="display:inline-block;background:#0b5ed7;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 26px;border-radius:8px">Download invoice (PDF)</a></p>
    <p style="color:#6b7280;font-size:13px">The link opens your name and address, so please do not share it.</p>
    <p style="color:#6b7280;font-size:13px">Need help? WhatsApp or call ${esc(BRAND.phone)}.</p>
    <p style="color:#6b7280;font-size:13px">— Team ${esc(site.name)}</p>
  </div>`,
  };
}

export function trackingEmail(order, items) {
  const site = siteOf(order);
  const t = trackingInfo(order);
  const shipped = order.order_status === 'shipped';
  const page = orderTrackLink(order);
  const by = t.courier ? ` with <b>${esc(t.courier)}</b>` : '';
  const button = (href, label) =>
    `<a href="${esc(href)}" style="display:inline-block;background:#0b5ed7;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 26px;border-radius:8px">${esc(label)}</a>`;

  const html = `
  <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#1b1f24">
    <h2 style="color:#0b1f3a">${shipped ? 'Your order is on its way' : 'Your parcel is booked'}, ${esc(order.customer_name)}!</h2>
    <p>Order <b>${esc(order.order_number)}</b> ${
      shipped ? `has been shipped${by}.` : `is packed and booked${by}. The courier will pick it up soon.`
    }</p>
    <div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;margin:16px 0">
      ${t.courier ? `Courier: <b>${esc(t.courier)}</b><br/>` : ''}
      Tracking number: <b>${esc(t.tracking_number)}</b>
    </div>
    <p style="text-align:center;margin:22px 0">${
      t.direct ? button(t.url, 'Track my parcel') : button(page, 'Track my order')
    }</p>
    ${t.url && !t.direct ? `<p style="font-size:14px">You can also paste the tracking number on the <a href="${esc(t.url)}">${esc(t.courier)} website</a>.</p>` : ''}
    <p style="font-size:14px">${
      shipped ? '' : 'Tracking starts to show updates after the courier picks up the parcel. '
    }${t.direct ? `See your order any time on <a href="${esc(page)}">our website</a>.` : ''}</p>
    ${items?.length ? `<p style="margin-bottom:4px"><b>In this order</b></p><ul style="margin-top:0;padding-left:20px">${items.map((i) => `<li>${esc(i.name)} × ${esc(i.quantity)}</li>`).join('')}</ul>` : ''}
    <p><b>Delivery address:</b><br/>${esc(order.address_line)}, ${esc(order.city)}, ${esc(order.state)} - ${esc(order.pincode)}</p>
    ${orderInvoiceLink(order) ? `<p style="font-size:14px"><a href="${esc(orderInvoiceLink(order))}">Download your GST invoice (PDF)</a></p>` : ''}
    <p style="color:#6b7280;font-size:13px">Need help? WhatsApp or call ${esc(BRAND.phone)}.</p>
    <p style="color:#6b7280;font-size:13px">— Team ${esc(site.name)}</p>
  </div>`;

  return { subject: `${shipped ? 'Order shipped' : 'Tracking details'} — ${order.order_number}`, html };
}

// Emails once per stage (booked, then shipped) and again only if the courier or number
// changes. Pressing Save twice does not email the customer twice.
const emailKey = (order) => [order.order_status, order.courier, order.tracking_number].join('|');

// changes: { order_status, courier, tracking_number, tracking_url? }
// Returns { order, email } where email is 'sent' | 'already_sent' | 'no_tracking' | 'not_needed' | 'failed'.
export async function saveTracking(supabase, order, changes) {
  const clean = cleanTracking(changes.courier, changes.tracking_number);
  const update = { ...changes, ...clean, updated_at: new Date().toISOString() };
  // A link kept from an earlier number would send the customer to the wrong parcel.
  if (!('tracking_url' in changes) && clean.tracking_number !== order.tracking_number) update.tracking_url = null;

  const { data: saved, error } = await supabase.from('orders').update(update).eq('id', order.id).select().single();
  if (error) throw error;

  if (!['confirmed', 'shipped'].includes(saved.order_status)) return { order: saved, email: 'not_needed' };
  if (!saved.tracking_number) return { order: saved, email: saved.order_status === 'shipped' ? 'no_tracking' : 'not_needed' };
  const key = emailKey(saved);
  if (saved.tracking_email_key === key) return { order: saved, email: 'already_sent' };

  // The order is saved by now, so an email problem is reported and never undoes the save.
  try {
    const { data: items } = await supabase.from('order_items').select('name,quantity').eq('order_id', saved.id);
    const result = await sendEmail({
      to: saved.email,
      ...trackingEmail(saved, items || []),
      from: siteSender(saved),
    });
    if (!result?.data) return { order: saved, email: 'failed' };
    await supabase
      .from('orders')
      .update({ tracking_email_key: key, tracking_email_at: new Date().toISOString() })
      .eq('id', saved.id);
    return { order: saved, email: 'sent' };
  } catch (e) {
    console.log('Tracking email failed:', e?.message);
    return { order: saved, email: 'failed' };
  }
}
