import { getServiceSupabase } from '../../lib/supabase.js';
import { sendEmail } from '../../lib/email.js';
import { canInvoice } from '../../lib/invoice-rules.js';
import { invoiceData } from '../../lib/invoice.js';
import { invoiceEmail, siteSender } from '../../lib/tracking.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
}

// The invoice shows a name, address and phone, so it opens only with the order's random track_token
// (in our emails, on the page after payment, and in the customer's own account).
export async function GET({ url }) {
  const token = (url.searchParams.get('t') || '').trim();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) return json(404, { error: 'Invoice not found.' });
  try {
    const supabase = getServiceSupabase();
    const { data: order, error } = await supabase.from('orders').select('id').eq('track_token', token).maybeSingle();
    if (error) throw error;
    if (!order) return json(404, { error: 'Invoice not found.' });
    const data = await invoiceData(supabase, order.id);
    return data ? json(200, data) : json(409, { error: 'The invoice is ready only after the order is paid.' });
  } catch (e) {
    console.log('Invoice failed:', e?.message);
    return json(500, { error: 'Could not make the invoice. Please try again, or message us on WhatsApp.' });
  }
}

// Order number + phone can be guessed by someone who knows the customer, so that way in never
// shows the invoice: the link goes to the email address on the order, at most once in 10 minutes.
export async function POST({ request }) {
  try {
    const { order_number, phone } = await request.json();
    if (!order_number || !phone) return json(400, { error: 'Enter both your order number and phone number.' });
    const supabase = getServiceSupabase();
    const { data: order, error } = await supabase
      .from('orders')
      .select('*')
      .eq('order_number', String(order_number).trim())
      .eq('phone', String(phone).trim())
      .maybeSingle();
    if (error) throw error;
    if (!order || !canInvoice(order)) return json(404, { error: 'No invoice found for this order.' });

    const now = new Date();
    const since = new Date(now - 10 * 60 * 1000).toISOString();
    const { data: claimed, error: claimErr } = await supabase
      .from('orders')
      .update({ invoice_email_at: now.toISOString() })
      .eq('id', order.id)
      .or(`invoice_email_at.is.null,invoice_email_at.lt.${since}`)
      .select('id');
    if (claimErr) throw claimErr;
    if (!claimed.length) return json(200, { message: 'We emailed your invoice a few minutes ago. Please check your inbox and spam folder.' });

    const result = await sendEmail({ to: order.email, from: siteSender(order), ...invoiceEmail(order) });
    if (!result?.data) {
      await supabase.from('orders').update({ invoice_email_at: null }).eq('id', order.id);
      return json(502, { error: 'Could not send the email. Please try again, or message us on WhatsApp.' });
    }
    return json(200, { message: 'Invoice link sent to the email address on this order.' });
  } catch (e) {
    console.log('Invoice email failed:', e?.message);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
}
