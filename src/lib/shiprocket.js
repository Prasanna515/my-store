// Shiprocket client and the booking steps used by /admin/ship.
// Needs two Worker secrets: SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD (an API user made in Shiprocket > Settings > API).
const BASE = 'https://apiv2.shiprocket.in/v1/external';
const TOKEN_MS = 8 * 24 * 60 * 60 * 1000; // Shiprocket tokens last 10 days
const LOCK_MS = 2 * 60 * 1000;

const RETRY_MS = 30 * 60 * 1000;

// Shiprocket blocks the API user after too many logins, so one login is shared by every
// Worker instance through a named cache (not reachable from the web), and a failed login
// is remembered for a while instead of being repeated on each click.
let memory = null; // { id, token, until } or { id, error, until }
const CACHE_KEY = 'https://shiprocket.internal/session';

const cacheStore = {
  async get() {
    if (memory) return memory;
    const hit = await (await caches.open('shiprocket')).match(CACHE_KEY).catch(() => null);
    return hit ? hit.json() : null;
  },
  async set(session) {
    memory = session;
    const seconds = Math.floor((session.until - Date.now()) / 1000);
    const res = new Response(JSON.stringify(session), { headers: { 'Cache-Control': `max-age=${seconds}` } });
    await (await caches.open('shiprocket')).put(CACHE_KEY, res).catch(() => {});
  },
};

export class ShiprocketError extends Error {}

function errorText(data, status) {
  const details = data?.errors ? Object.values(data.errors).flat().join(' ') : '';
  const awb = data?.response?.data?.awb_assign_error;
  return [data?.message, details, awb].filter((s) => typeof s === 'string' && s).join(' ') || `Shiprocket answered with error ${status}.`;
}

export function createClient({ email, password, fetchFn = (...a) => fetch(...a), store = cacheStore }) {
  if (!email || !password) {
    throw new ShiprocketError('Shiprocket is not connected yet. Add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD as Secrets in Cloudflare > Settings > Variables and Secrets.');
  }

  // Ties a saved session to this exact login, so a new password is tried at once.
  let id;
  async function sessionId() {
    if (!id) {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${email}\n${password}`));
      id = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    return id;
  }

  async function login() {
    const res = await fetchFn(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) {
      const error = 'Shiprocket login failed: ' + errorText(data, res.status);
      await store.set({ id: await sessionId(), error, until: Date.now() + RETRY_MS });
      throw new ShiprocketError(error);
    }
    await store.set({ id: await sessionId(), token: data.token, until: Date.now() + TOKEN_MS });
    return data.token;
  }

  async function getToken() {
    const s = await store.get();
    if (!s || s.id !== (await sessionId()) || s.until < Date.now()) return login();
    if (s.error) throw new ShiprocketError(`${s.error} The next try is possible after ${Math.ceil((s.until - Date.now()) / 60000)} minutes.`);
    return s.token;
  }

  async function call(method, path, body, retried = false) {
    const token = retried ? await login() : await getToken();
    const res = await fetchFn(BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && !retried) return call(method, path, body, true);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ShiprocketError(errorText(data, res.status));
    return data;
  }

  return {
    async pickupLocations() {
      const d = await call('GET', '/settings/company/pickup');
      return (d?.data?.shipping_address || []).map((a) => ({ name: a.pickup_location, pincode: String(a.pin_code || ''), city: a.city || '' }));
    },
    async couriers({ from, to, weight }) {
      const q = new URLSearchParams({ pickup_postcode: from, delivery_postcode: to, weight: String(weight), cod: '0' });
      const d = await call('GET', `/courier/serviceability/?${q}`);
      return (d?.data?.available_courier_companies || [])
        .map((c) => ({ id: c.courier_company_id, name: c.courier_name, rate: Number(c.rate), days: c.estimated_delivery_days || '' }))
        .filter((c) => c.id && Number.isFinite(c.rate))
        .sort((a, b) => a.rate - b.rate);
    },
    createOrder: (payload) => call('POST', '/orders/create/adhoc', payload),
    assignAwb: (shipment_id, courier_id) => call('POST', '/courier/assign/awb', { shipment_id, courier_id }),
    requestPickup: (shipment_id) => call('POST', '/courier/generate/pickup', { shipment_id: [shipment_id] }),
    label: (shipment_id) => call('POST', '/courier/generate/label', { shipment_id: [shipment_id] }),
  };
}

// Why an order can't be shipped, or null when it can.
export function shipBlocker(order) {
  if (order.payment_status !== 'paid') return 'This order is not paid, so it cannot be shipped.';
  if (order.order_status !== 'confirmed') return `This order is "${order.order_status}". Only confirmed orders can be booked.`;
  if (order.tracking_number) return 'This order already has a tracking number.';
  return null;
}

export function parsePackage(p) {
  const num = (v, max, name) => {
    const n = Number(v);
    if (!(n > 0 && n <= max)) throw new ShiprocketError(`Enter a valid ${name}.`);
    return n;
  };
  return {
    weight: num(p?.weight, 30, 'weight in kg'),
    length: num(p?.length, 150, 'length in cm'),
    breadth: num(p?.breadth, 150, 'breadth in cm'),
    height: num(p?.height, 150, 'height in cm'),
  };
}

export function orderPayload(order, items, pickup, pkg) {
  const phone = String(order.phone || '').replace(/\D/g, '').slice(-10);
  if (phone.length !== 10) throw new ShiprocketError('The customer phone number is not a 10-digit number.');
  const [first, ...rest] = String(order.customer_name || '').trim().split(/\s+/);
  const ist = new Date(new Date(order.created_at).getTime() + 330 * 60000).toISOString();
  return {
    order_id: order.order_number,
    order_date: ist.slice(0, 16).replace('T', ' '),
    pickup_location: pickup,
    billing_customer_name: first || 'Customer',
    billing_last_name: rest.join(' '),
    billing_address: order.address_line,
    billing_city: order.city,
    billing_pincode: order.pincode,
    billing_state: order.state,
    billing_country: 'India',
    billing_email: order.email,
    billing_phone: phone,
    shipping_is_billing: true,
    order_items: items.map((i) => ({ name: i.name, sku: i.sku, units: i.quantity, selling_price: Number(i.unit_price), ...(i.hsn_code ? { hsn: i.hsn_code } : {}) })),
    payment_method: 'Prepaid',
    shipping_charges: Number(order.shipping_charge) || 0,
    total_discount: Number(order.discount) || 0,
    sub_total: Math.round(items.reduce((s, i) => s + Number(i.unit_price) * i.quantity, 0) * 100) / 100, // Shiprocket takes total_discount off this itself
    ...pkg,
  };
}

async function save(db, orderId, values) {
  const { data, error } = await db.from('shipments').update({ ...values, updated_at: new Date().toISOString() }).eq('order_id', orderId).select('*').single();
  if (error) throw error;
  return data;
}

// Books one parcel. Each finished step is saved, so pressing the button again carries on from
// where it stopped and never creates a second parcel for the same order.
// saveTracking is passed in from tracking.js; it saves the order and emails the customer.
export async function bookShipment({ db, saveTracking, client, order, items, pickup, pkg, courierId }) {
  const now = Date.now();
  const { error: insErr } = await db.from('shipments').upsert({ order_id: order.id }, { onConflict: 'order_id', ignoreDuplicates: true });
  if (insErr) throw insErr;
  const { data: locked, error: lockErr } = await db
    .from('shipments')
    .update({ locked_at: new Date(now).toISOString() })
    .eq('order_id', order.id)
    .or(`locked_at.is.null,locked_at.lt.${new Date(now - LOCK_MS).toISOString()}`)
    .select('*');
  if (lockErr) throw lockErr;
  if (!locked?.length) throw new ShiprocketError('This order is already being booked. Wait two minutes and reload the page.');
  let s = locked[0];

  try {
    if (!s.awb) {
      const blocked = shipBlocker(order);
      if (blocked) throw new ShiprocketError(blocked);
    }
    if (!s.sr_shipment_id) {
      const d = await client.createOrder(orderPayload(order, items, pickup, pkg));
      if (!d.shipment_id) throw new ShiprocketError(errorText(d, 'without a shipment number'));
      s = await save(db, order.id, { sr_order_id: d.order_id, sr_shipment_id: d.shipment_id });
    }
    if (!s.awb) {
      const d = await client.assignAwb(s.sr_shipment_id, courierId);
      const a = d?.response?.data;
      if (!a?.awb_code) throw new ShiprocketError(errorText(d, 'without a tracking number'));
      s = await save(db, order.id, { awb: String(a.awb_code), courier: a.courier_name || '' });
    }
    let email = 'already_sent';
    if (order.tracking_number !== s.awb) {
      // Shiprocket's own page follows the parcel whichever courier carries it.
      ({ email } = await saveTracking(db, order, {
        order_status: order.order_status,
        courier: s.courier,
        tracking_number: s.awb,
        tracking_url: `https://shiprocket.co/tracking/${encodeURIComponent(s.awb)}`,
      }));
    }

    // The parcel is booked. A problem in the next two steps is shown, but does not undo it.
    const warnings = [];
    if (email === 'failed') warnings.push('The tracking email to the customer was not sent.');
    if (!s.pickup_requested) {
      try {
        // Some couriers are scheduled as soon as the AWB is assigned; that counts as done.
        await client.requestPickup(s.sr_shipment_id).catch((e) => {
          if (!/already/i.test(e.message)) throw e;
        });
        s = await save(db, order.id, { pickup_requested: true });
      } catch (e) {
        warnings.push('Pickup was not scheduled: ' + e.message);
      }
    }
    if (!s.label_url) {
      try {
        const d = await client.label(s.sr_shipment_id);
        if (!d.label_url) throw new ShiprocketError(errorText(d, 'without a label'));
        s = await save(db, order.id, { label_url: d.label_url });
      } catch (e) {
        warnings.push('Label was not created: ' + e.message);
      }
    }
    return { shipment: s, warnings };
  } finally {
    await db.from('shipments').update({ locked_at: null }).eq('order_id', order.id);
  }
}
