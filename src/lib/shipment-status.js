// Moves an order to shipped or delivered when Shiprocket says so. Run by the timer (src/lib/jobs.js).
// Only parcels booked on /admin/ship are followed. Statuses set by hand are never moved back.
import { env as cfEnv } from 'cloudflare:workers';
import { createClient, dbStore } from './shiprocket.js';
import { saveTracking } from './tracking.js';

const CHECK_EVERY_MS = 10 * 60 * 1000; // also keeps two runs at once from handling the same parcel
// After a refused login the timer waits this much longer than a person on /admin/ship has to,
// so that it does not keep Shiprocket's block on the API user going.
const LOGIN_EXTRA_WAIT_MS = 6 * 60 * 60 * 1000;
const GIVE_UP_MS = 45 * 24 * 60 * 60 * 1000;

const ON_THE_WAY = /^(picked up|shipped|in transit|out for delivery|undelivered|delayed|misrouted|reached (at )?destination hub|reached warehouse)\b/i;

// The order status that a courier status stands for, or null when the order should stay as it is.
// "RTO ..." (coming back to us), lost, cancelled and the like are left for a person to decide.
export function orderStatusFor(courierStatus) {
  const s = String(courierStatus || '').trim().replace(/[_-]+/g, ' ');
  if (/^delivered$/i.test(s)) return 'delivered';
  return ON_THE_WAY.test(s) ? 'shipped' : null;
}

async function checkOne(db, client, shipment, save) {
  const status = await client.trackStatus(shipment.awb);
  if (!status) return null;
  const { error } = await db.from('shipments').update({ courier_status: status }).eq('order_id', shipment.order_id);
  if (error) throw error;

  const next = orderStatusFor(status);
  if (!next) return null;

  // Read again: someone may have changed the order while Shiprocket was answering.
  const { data: order, error: orderErr } = await db.from('orders').select('*, order_items(partner_product_id)').eq('id', shipment.order_id).single();
  if (orderErr) throw orderErr;
  const { order_items: items, ...row } = order;
  if (row.tracking_number !== shipment.awb) return null;
  if (!(row.order_status === 'confirmed' || (row.order_status === 'shipped' && next === 'delivered'))) return null;

  // A partner sends the rest of a mixed order in another parcel, so ours arriving does not finish it.
  const mixed = items.some((i) => i.partner_product_id);
  const order_status = next === 'delivered' && mixed ? 'shipped' : next;
  if (order_status === row.order_status) return null;

  await save(db, row, { order_status, courier: row.courier, tracking_number: row.tracking_number });
  return order_status;
}

export async function updateShipmentStatuses(db, { site }, { client, save = saveTracking } = {}) {
  if (!client) {
    const email = (cfEnv.SHIPROCKET_EMAIL || '').trim();
    const password = (cfEnv.SHIPROCKET_PASSWORD || '').trim();
    if (!email || !password) return { skipped: 'Shiprocket is not connected' };
    client = createClient({ email, password, store: dbStore(db), extraWaitMs: LOGIN_EXTRA_WAIT_MS });
  }

  const before = (ms) => new Date(Date.now() - ms).toISOString();
  const { data: open, error } = await db
    .from('shipments')
    .select('order_id, awb, orders!inner(site, order_status)')
    .eq('orders.site', site)
    .in('orders.order_status', ['confirmed', 'shipped'])
    .not('awb', 'is', null)
    .gte('created_at', before(GIVE_UP_MS))
    .order('status_checked_at', { nullsFirst: true })
    .limit(10);
  if (error) throw error;

  const result = { checked: 0, shipped: 0, delivered: 0, failed: 0 };
  let firstError;
  for (const shipment of open) {
    const { data: claimed, error: claimErr } = await db
      .from('shipments')
      .update({ status_checked_at: new Date().toISOString() })
      .eq('order_id', shipment.order_id)
      .or(`status_checked_at.is.null,status_checked_at.lt.${before(CHECK_EVERY_MS)}`)
      .select('order_id');
    if (claimErr) throw claimErr;
    if (!claimed.length) continue;

    result.checked++;
    try {
      const changed = await checkOne(db, client, shipment, save);
      if (changed) result[changed]++;
    } catch (e) {
      result.failed++;
      firstError ||= e;
      console.log(`Shiprocket status of order ${shipment.order_id} failed:`, e?.message);
    }
  }
  // Every parcel failing means Shiprocket itself is the problem, so let the timer show it.
  if (result.failed && result.failed === result.checked) throw firstError;
  return result;
}
