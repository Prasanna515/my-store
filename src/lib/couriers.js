// Couriers we ship with, and how to open a parcel on each courier's own tracking page.
// Safe to import in the browser: no secrets, no server-only modules.
// `url` opens straight on the parcel. `page` is for couriers whose site has no such
// link: the customer lands on the tracking page and pastes the number.
export const COURIERS = [
  { name: 'Delhivery', match: /delhiv|delhev/i, url: (n) => `https://www.delhivery.com/track-v2/package/${n}` },
  { name: 'Shiprocket', match: /ship\s*rocket/i, url: (n) => `https://shiprocket.co/tracking/${n}` },
  { name: 'DTDC', match: /dtdc/i, url: (n) => `https://www.dtdc.com/track-your-shipment/?awb=${n}` },
  { name: 'Blue Dart', match: /blue\s*dart/i, url: (n) => `https://www.bluedart.com/trackdartresultthirdparty?trackFor=0&trackNo=${n}` },
  { name: 'Ekart', match: /e-?kart/i, url: (n) => `https://www.ekartlogistics.com/ekartlogistics-web/shipmenttrack/${n}` },
  { name: 'Xpressbees', match: /xpress\s*bees/i, url: (n) => `https://www.xpressbees.com/shipment/tracking?awbNo=${n}` },
  { name: 'ST Courier', match: /\bst\s*courier/i, page: 'https://stcourier.com/track/shipment' },
  { name: 'India Post', match: /india\s*post|speed\s*post/i, page: 'https://www.indiapost.gov.in/' },
  { name: 'Professional Couriers', match: /professional|\btpc\b/i, page: 'https://www.tpcindia.com/' },
];

const find = (text) => COURIERS.find((c) => c.match.test(text || ''));

// Tidies what was typed in admin. "65090910001584-delhivery courier" in the number box
// becomes { courier: 'Delhivery', tracking_number: '65090910001584' }.
export function cleanTracking(courier, trackingNumber) {
  const raw = String(trackingNumber || '').trim();
  const known = find(courier) || find(raw);
  let number = raw;
  if (find(raw)) {
    // Mixed text: the tracking number is the longest piece that contains digits.
    const parts = raw.split(/[^A-Za-z0-9]+/).filter((p) => /\d/.test(p));
    number = parts.sort((a, b) => b.length - a.length)[0] || '';
  }
  return {
    courier: known?.name || String(courier || '').trim() || null,
    tracking_number: number.replace(/\s+/g, '') || null,
  };
}

// Everything a page or email needs to show for one order.
// `tracking_url` on the order (e.g. sent by a courier integration) wins over the built link.
export function trackingInfo(order) {
  const { courier, tracking_number } = cleanTracking(order?.courier, order?.tracking_number);
  const c = find(courier);
  let url = null;
  let direct = false;
  if (/^https:\/\//i.test(order?.tracking_url || '')) {
    url = order.tracking_url;
    direct = true;
  } else if (tracking_number && c?.url) {
    url = c.url(encodeURIComponent(tracking_number));
    direct = true;
  } else if (tracking_number && c?.page) {
    url = c.page;
  }
  return { courier, tracking_number, url, direct };
}
