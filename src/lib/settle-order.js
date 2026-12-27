// Everything that happens once an order's payment is confirmed. Used by the payment page
// (/api/verify-payment) and by the timer that finds payments we were never told about.
import { env as cfEnv } from 'cloudflare:workers';
import { sendEmail, orderEmailHtml } from './email.js';
import { orderInvoiceLink, orderTrackLink } from './tracking.js';
import { issueInvoice } from './invoice.js';
import { partnerMessage } from './partner.js';

export async function settleOrder(supabase, order, paymentId) {
  // Only the call that changes the order to paid goes on, so the mails go out once.
  const { data: changed, error } = await supabase
    .from('orders')
    .update({ payment_status: 'paid', razorpay_payment_id: paymentId, order_status: 'confirmed' })
    .eq('id', order.id)
    .neq('payment_status', 'paid')
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!changed) return;

  // The customer has paid, so a stock problem is reported to us instead of failing the order.
  let stockNote = '';
  const { error: stockErr } = await supabase.rpc('deduct_order_stock', { p_order_id: order.id });
  if (stockErr) {
    console.log('Stock not deducted:', order.order_number, stockErr.message);
    stockNote = '<p style="color:#b91c1c"><b>Check the stock: this order is paid, but its stock could not be deducted.</b></p>';
  }

  // Number the invoice now, in order of payment. The payment is already saved, so a problem here
  // must not fail the order; the number is then given when the invoice is first opened.
  try { await issueInvoice(supabase, order.id); } catch (e) { console.log('Invoice number failed:', e?.message); }

  const { data: orderItems } = await supabase
    .from('order_items')
    .select('sku,name,quantity,unit_price,list_price,partner_product_id')
    .eq('order_id', order.id);

  const emailHtml = orderEmailHtml({
    order_number: order.order_number,
    customer_name: order.customer_name,
    items: orderItems || [],
    subtotal: order.subtotal,
    shipping_charge: order.shipping_charge,
    cod_fee: order.cod_fee,
    discount: order.discount,
    coupon_code: order.coupon_code,
    total: order.total,
    payment_method: order.payment_method,
    address_line: order.address_line,
    city: order.city,
    state: order.state,
    pincode: order.pincode,
    track_link: orderTrackLink(order),
    invoice_link: orderInvoiceLink({ ...order, payment_status: 'paid', order_status: 'confirmed' }),
  });
  await sendEmail({ to: order.email, subject: `Order Confirmed — ${order.order_number}`, html: emailHtml });
  const adminEmail = (cfEnv.ADMIN_NOTIFY_EMAIL || '').trim();
  if (adminEmail) {
    const forward = partnerMessage(order, orderItems);
    const escaped = forward.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const adminHtml = forward ? `<h3>Send this to Zbotic</h3><pre style="white-space:pre-wrap;background:#f1f5f9;padding:12px">${escaped}</pre>${emailHtml}` : emailHtml;
    await sendEmail({ to: adminEmail, subject: `New Order — ${order.order_number}`, html: stockNote + adminHtml });
  }
}
