import { env as cfEnv } from 'cloudflare:workers';
import { verifySessionValue, COOKIE } from '../../../lib/admin-auth.js';
import { getServiceSupabase } from '../../../lib/supabase.js';
import { saveTracking } from '../../../lib/tracking.js';
import { createClient, dbStore, parsePackage, shipBlocker, bookShipment, ShiprocketError } from '../../../lib/shiprocket.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

// action "couriers" only looks up prices. action "book" books the parcel and is charged to the Shiprocket wallet.
export async function POST({ request, cookies }) {
  try {
    const authed = await verifySessionValue(cookies.get(COOKIE)?.value);
    if (!authed) return json(401, { error: 'Not logged in.' });

    const body = await request.json();
    const db = getServiceSupabase();
    const { data: order } = await db.from('orders').select('*').eq('id', Number(body.order_id)).single();
    if (!order) return json(404, { error: 'Order not found.' });

    const { data: items, error: itemsErr } = await db.from('order_items').select('sku,name,quantity,unit_price,hsn_code').eq('order_id', order.id).is('partner_product_id', null);
    if (itemsErr) throw itemsErr;
    if (!items.length) return json(400, { error: 'Zbotic ships every item in this order. Send them the order instead (Admin > View).' });

    const client = createClient({ email: (cfEnv.SHIPROCKET_EMAIL || '').trim(), password: (cfEnv.SHIPROCKET_PASSWORD || '').trim(), store: dbStore(db) });

    if (body.action === 'couriers') {
      const blocked = shipBlocker(order);
      if (blocked) return json(400, { error: blocked });
      const pkg = parsePackage(body);
      const pickups = await client.pickupLocations();
      // The Shiprocket account also holds suppliers' addresses, so never fall back to just the first one.
      const wanted = body.pickup || cfEnv.SHIPROCKET_PICKUP;
      const pickup = pickups.find((p) => p.name === wanted);
      if (!pickup) return json(400, { error: `The pickup address "${wanted || ''}" was not found in Shiprocket (Settings > Pickup Addresses).` });
      const couriers = await client.couriers({ from: pickup.pincode, to: order.pincode, weight: pkg.weight });
      return json(200, { pickups, pickup: pickup.name, couriers });
    }

    if (body.action === 'book') {
      const courierId = Number(body.courier_id);
      if (!courierId || !body.pickup) return json(400, { error: 'Choose a courier first.' });
      const result = await bookShipment({ db, saveTracking, client, order, items, pickup: body.pickup, pkg: parsePackage(body), courierId });
      return json(200, result);
    }

    return json(400, { error: 'Unknown action.' });
  } catch (e) {
    return json(e instanceof ShiprocketError ? 400 : 500, { error: e?.message || 'Shiprocket request failed.' });
  }
}
