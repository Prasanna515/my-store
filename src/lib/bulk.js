// Bulk price: buying BULK.minQty or more of the same product takes BULK.percentOff off each piece.
// Own items only: partner items are sold at the partner's price. An item at its bulk price gets no
// coupon on top. Used by the pages to show prices and re-run on the server in /api/checkout.
// Keep percentOff well under the usual 30% markup, so a product never sells below its cost.
export const BULK = { minQty: 5, percentOff: 5 };

export function isBulk(qty, partner) {
  return !partner && Number(qty) >= BULK.minQty;
}

export function bulkPrice(price) {
  return Math.round(Number(price) * (100 - BULK.percentOff)) / 100;
}

const paise = (n) => Math.round(n * 100) / 100;

// line: { price, qty, partner }. `list` is the amount before the bulk price: free shipping counts on it,
// so buying the fifth piece never costs a customer their free shipping.
export function priceLine({ price, qty, partner }) {
  const bulk = isBulk(qty, partner);
  const unit = bulk ? bulkPrice(price) : Number(price);
  return { bulk, unit, amount: paise(unit * qty), list: paise(Number(price) * qty) };
}

// lines: [{ price, qty, partner }]
export function priceCart(lines) {
  const priced = lines.map((l) => ({ ...priceLine(l), partner: !!l.partner }));
  const sum = (key, keep = () => true) => paise(priced.filter(keep).reduce((s, l) => s + l[key], 0));
  const subtotal = sum('amount');
  const listSubtotal = sum('list');
  return {
    lines: priced,
    subtotal,
    listSubtotal,
    bulkSaving: paise(listSubtotal - subtotal),
    couponSubtotal: sum('amount', (l) => !l.partner && !l.bulk),
  };
}

// Whole rupees stay "₹159"; paise always show two digits: "₹151.05".
export function rupees(n) {
  const v = Number(n);
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
