// Delivery charge. Our own items and partner items leave from two places as two parcels, so each
// part of the cart has its own charge. Used by the checkout page and re-run on the server.
export const PARTNER_SHIPPING = { flat: 80, freeAbove: 999 };

// lines: [{ amount, partner }]; own: { flat, freeAbove (null = never free) }
export function shippingFor(lines, own) {
  const sum = (partner) => lines.filter((l) => !!l.partner === partner).reduce((s, l) => s + Number(l.amount), 0);
  const part = (subtotal, has, rule) => ({
    has,
    subtotal,
    charge: !has || (rule.freeAbove != null && subtotal >= rule.freeAbove) ? 0 : Number(rule.flat) || 0,
  });
  const ownPart = part(sum(false), lines.some((l) => !l.partner), own);
  const partnerPart = part(sum(true), lines.some((l) => l.partner), PARTNER_SHIPPING);
  return { own: ownPart, partner: partnerPart, total: ownPart.charge + partnerPart.charge };
}
