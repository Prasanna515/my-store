// Cart hint: how far the cart is from free shipping, and which small own products can close the gap.
// The charge and the limit always come from the settings table; nothing is written in here.

// Parts most projects need, most useful first. Codes that are inactive or out of stock are skipped.
const STAPLES = [
  'C-0170', 'C-0169', 'C-0167', 'S-0006', 'C-0174', 'P-0110', 'S-0148', 'P-0126', 'P-0138', 'S-0009',
  'S-0003', 'S-0001', 'S-0030', 'S-0016', 'M-0040', 'C-0172', 'S-0002', 'M-0026', 'P-0164', 'C-0168', 'C-0192',
];
const rank = (p) => {
  const i = STAPLES.indexOf(p.sku);
  return i < 0 ? STAPLES.length : i;
};

// Above this gap one small part cannot finish the job, so just show useful small parts.
const SMALL_GAP = 150;
const SMALL_PRICE = 150;

// amount: what counts towards the limit (before bulk price and coupon). null = nothing to show.
export function freeShippingStatus(amount, { flat, freeAbove }) {
  if (freeAbove == null || !(flat > 0) || !(amount > 0)) return null;
  const gap = Math.max(0, Math.ceil(freeAbove - amount));
  return { gap, flat, freeAbove, percent: Math.min(100, Math.floor((amount / freeAbove) * 100)) };
}

// products: in-stock own products. inCart: ids already in the cart.
export function pickAddons(products, { gap, inCart = [], limit = 4 }) {
  const have = new Set(inCart.map(String));
  // A second item of a kind already in the cart is usually not what is missing, so those come later.
  const kinds = new Set(products.filter((p) => have.has(String(p.id))).map((p) => p.category_id));
  const same = (p) => (kinds.has(p.category_id) ? 1 : 0);
  const staple = (p) => (rank(p) < STAPLES.length ? 0 : 1);
  const price = (p) => Number(p.selling_price);
  const free = products.filter((p) => !have.has(String(p.id)) && p.stock > 0 && p.image_url);

  const small = free
    .filter((p) => price(p) <= SMALL_PRICE)
    .sort((a, b) => staple(a) - staple(b) || same(a) - same(b) || rank(a) - rank(b) || price(a) - price(b));
  if (gap > SMALL_GAP) return small.slice(0, limit);

  // One of these alone reaches free shipping: the cheapest useful ones first.
  const closes = free
    .filter((p) => price(p) >= gap && price(p) <= gap + 60)
    .sort((a, b) => staple(a) - staple(b) || same(a) - same(b) || price(a) - price(b) || rank(a) - rank(b));
  return [...new Set([...closes, ...small])].slice(0, limit);
}
