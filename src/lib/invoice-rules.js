// GST invoice rules and sums. No server imports, so pages in the browser can use canInvoice() too.

// Same test as issue_invoice() in scripts/invoices.sql.
export function canInvoice(o) {
  if (['cancelled', 'returned'].includes(o.order_status)) return false;
  return (
    ['paid', 'cod_collected'].includes(o.payment_status) ||
    (o.payment_status === 'cod_due' && ['shipped', 'delivered'].includes(o.order_status))
  );
}

// [GST state code, name, first digits of its PIN codes]
const STATES = [
  ['01', 'Jammu and Kashmir', ['18', '19']],
  ['02', 'Himachal Pradesh', ['17']],
  ['03', 'Punjab', ['14', '15', '16']],
  ['04', 'Chandigarh', ['1600', '1601']],
  ['05', 'Uttarakhand', ['244712', '244713', '2460', '2461', '2464', '2465', '2467', '2470', '2476', '248', '249', '262', '263']],
  ['06', 'Haryana', ['12', '13']],
  ['07', 'Delhi', ['11']],
  ['08', 'Rajasthan', ['30', '31', '32', '33', '34']],
  ['09', 'Uttar Pradesh', ['20', '21', '22', '23', '24', '25', '26', '27', '28']],
  ['10', 'Bihar', ['80', '81', '82', '84', '85']],
  ['11', 'Sikkim', ['737']],
  ['12', 'Arunachal Pradesh', ['790', '791', '792']],
  ['13', 'Nagaland', ['797', '798']],
  ['14', 'Manipur', ['795']],
  ['15', 'Mizoram', ['796']],
  ['16', 'Tripura', ['799']],
  ['17', 'Meghalaya', ['793', '794']],
  ['18', 'Assam', ['78']],
  ['19', 'West Bengal', ['70', '71', '72', '73', '74']],
  ['20', 'Jharkhand', ['814', '815', '816', '82', '83']],
  ['21', 'Odisha', ['75', '76', '77']],
  ['22', 'Chhattisgarh', ['49']],
  ['23', 'Madhya Pradesh', ['45', '46', '47', '48']],
  ['24', 'Gujarat', ['36', '37', '38', '39']],
  ['26', 'Dadra and Nagar Haveli and Daman and Diu', ['3621', '3625', '3962']],
  ['27', 'Maharashtra', ['40', '41', '42', '43', '44']],
  ['29', 'Karnataka', ['56', '57', '58', '59']],
  ['30', 'Goa', ['403']],
  ['31', 'Lakshadweep', ['68255']],
  ['32', 'Kerala', ['67', '68', '69']],
  ['33', 'Tamil Nadu', ['60', '61', '62', '63', '64']],
  ['34', 'Puducherry', ['6050', '6051', '6096', '533464', '673310']],
  ['35', 'Andaman and Nicobar Islands', ['744']],
  ['36', 'Telangana', ['50']],
  ['37', 'Andhra Pradesh', ['51', '52', '53']],
  ['38', 'Ladakh', ['194']],
];
const ALIASES = {
  tn: '33', tamizhnadu: '33', தமிழ்நாடு: '33', pondicherry: '34', pondy: '34', orissa: '21', uttaranchal: '05',
  newdelhi: '07', ncr: '07', up: '09', mp: '23', ap: '37', ts: '36', wb: '19', ka: '29', kl: '32', mh: '27',
  jammukashmir: '01', damananddiu: '26', dadraandnagarhaveli: '26', andamanandnicobar: '35',
};
const squash = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/&/g, 'and').replace(/[\s.,\-_()]/g, '');

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

// The state box at checkout is free text ("tamilnadu ", "Utttar pradesh"), and the state decides
// CGST+SGST or IGST. The typed name is used when it is recognisable, otherwise the PIN code.
export function gstState(typed, pincode) {
  const find = (code) => STATES.find((s) => s[0] === code);
  const key = squash(typed);
  let hit = STATES.find((s) => squash(s[1]) === key) || find(ALIASES[key]);
  if (!hit && key.length > 5) {
    const near = STATES.filter((s) => distance(squash(s[1]), key) <= 2);
    if (near.length === 1) hit = near[0];
  }
  if (!hit) {
    let best = 0;
    for (const s of STATES) {
      for (const p of s[2]) if (p.length > best && String(pincode).startsWith(p)) { hit = s; best = p.length; }
    }
  }
  return hit ? { code: hit[0], name: hit[1] } : null;
}

const paise = (n) => Math.round(Number(n || 0) * 100);

// Shop prices include GST, so tax is taken out of what the customer paid. All sums are in paise and
// the grand total is always exactly order.total.
export function invoiceSums(order, items, sellerStateCode) {
  const state = gstState(order.state, order.pincode);
  const igst = !!state && state.code !== sellerStateCode;

  const lines = items.map((i) => ({
    name: i.name,
    sku: i.sku,
    hsn: i.hsn_code || '',
    qty: i.quantity,
    price: paise(i.unit_price),
    rate: Number(i.gst_rate ?? 18),
    gross: paise(i.unit_price) * i.quantity,
    discount: 0,
    partner: i.partner_product_id != null,
    listPrice: i.list_price != null ? paise(i.list_price) : 0, // set when sold at the bulk price
  }));

  // Coupons count for our own items not already at a bulk price; share the discount by value, last line takes the rounding.
  let left = paise(order.discount);
  if (left > 0) {
    const own = lines.filter((l) => !l.partner && !l.listPrice);
    const share = own.length ? own : lines;
    const base = share.reduce((s, l) => s + l.gross, 0);
    const total = left;
    share.forEach((l, n) => {
      l.discount = n === share.length - 1 ? left : Math.round((total * l.gross) / base);
      left -= l.discount;
    });
  }

  // Delivery is part of the same supply, so it carries the rate of the goods (highest, if mixed).
  const topRate = Math.max(...lines.map((l) => l.rate));
  const extra = (name, amount) =>
    amount > 0 && lines.push({ name, sku: '', hsn: '', qty: 1, price: amount, rate: topRate, gross: amount, discount: 0 });
  extra('Shipping', paise(order.shipping_charge));
  extra('Cash on Delivery charge', paise(order.cod_fee));

  for (const l of lines) {
    l.amount = l.gross - l.discount;
    const tax = (l.amount * l.rate) / (100 + l.rate);
    if (igst) l.igst = Math.round(tax);
    else l.cgst = l.sgst = Math.round(tax / 2); // the two halves must be equal
    l.taxable = l.amount - (igst ? l.igst : l.cgst + l.sgst);
  }

  const sum = (key) => lines.reduce((s, l) => s + (l[key] || 0), 0);
  const totals = { discount: sum('discount'), taxable: sum('taxable'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), amount: sum('amount') };
  if (totals.amount !== paise(order.total)) {
    throw new Error(`Invoice total ${totals.amount} does not match order ${order.order_number} total ${paise(order.total)}.`);
  }
  return { state, igst, lines, totals };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}`.trim();
  for (const [size, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']]) {
    if (n >= size) return `${words(Math.floor(n / size))} ${name} ${words(n % size)}`.trim();
  }
}
export function amountInWords(p) {
  const rupees = Math.floor(p / 100);
  const rest = p % 100;
  return `Rupees ${words(rupees) || 'Zero'}${rest ? ` and ${words(rest)} Paise` : ''} Only`;
}
