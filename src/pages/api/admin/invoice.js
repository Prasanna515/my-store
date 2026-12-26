import { verifySessionValue, COOKIE } from '../../../lib/admin-auth.js';
import { getServiceSupabase } from '../../../lib/supabase.js';
import { invoiceData } from '../../../lib/invoice.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}

export async function GET({ url, cookies }) {
  try {
    if (!(await verifySessionValue(cookies.get(COOKIE)?.value))) return json(401, { error: 'Not logged in.' });
    const id = Number(url.searchParams.get('order_id'));
    if (!Number.isInteger(id) || id <= 0) return json(400, { error: 'Missing order_id.' });
    const data = await invoiceData(getServiceSupabase(), id);
    return data ? json(200, data) : json(409, { error: 'The invoice is ready only after the order is paid.' });
  } catch (e) {
    return json(500, { error: e?.message || 'Could not make the invoice.' });
  }
}
