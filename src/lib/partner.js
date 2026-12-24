// Partner (dropship) items: sold on Robo9, shipped by Zbotic. Staff keep price and stock up to date in /admin/partner.
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');

export const supplierLink = (p) => p.supplier_url || `https://zbotic.in/?s=${encodeURIComponent(p.sku)}&post_type=product`;

// Message to forward to the partner for the items they ship, or '' when the order has none.
export function partnerMessage(order, items) {
  const theirs = (items || []).filter((i) => i.partner_product_id);
  if (!theirs.length) return '';
  return [
    `Dropship order ${order.order_number}`,
    ...theirs.map((i) => `${i.sku} x ${i.quantity} - ${i.name}`),
    '',
    'Ship to:',
    order.customer_name,
    order.address_line,
    `${order.city}, ${order.state} - ${order.pincode}`,
    `Phone: ${order.phone}`,
    '',
    'Please confirm stock, reselling price and shipping. Plain packing, no invoice inside.',
  ].join('\n');
}
