// Draws the GST tax invoice as an A4 PDF. Runs in the browser (see src/pages/invoice.astro).
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { amountInWords, invoiceSums } from './invoice-rules.js';

const W = 595.28;
const H = 841.89;
const M = 36;
const INK = rgb(0.11, 0.12, 0.14);
const GREY = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.82, 0.84, 0.87);
const HEAD = rgb(0.95, 0.96, 0.98);

const money = (p) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d) =>
  new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });

// The built-in PDF fonts cover Western letters only.
const plain = (s) =>
  String(s ?? '').normalize('NFC').replace(/[\u200b-\u200f\ufeff]/g, '').replace(/₹/g, 'Rs.').replace(/\s+/g, ' ').trim();
const isLatin = (s) => /^[\x20-\x7e\xa0-\xff–—‘’“”•…™€]*$/.test(s);

// seller: { name, legalName, gstin, address, email, phone, url, stateCode, stateName }
// logo: PNG bytes of the shop's logo; without it the shop's name is written instead.
export async function invoicePdf({ order, items, seller, logo }) {
  const { state, igst, lines, totals } = invoiceSums(order, items, seller.stateCode);
  const doc = await PDFDocument.create();
  doc.setTitle(`Invoice ${order.invoice_number}`);
  doc.setAuthor(seller.legalName);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Tamil, Hindi and other scripts: the built-in fonts lack them and pdf-lib spaces them wrongly, so
  // the browser writes that text and it goes into the PDF as a sharp picture.
  const pictures = [];
  const brush = (size, font) => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${font === bold ? 'bold ' : ''}${size}px Arial, sans-serif`;
    return ctx;
  };
  const picture = (t, size, font, color) => {
    const scale = 6;
    const w = brush(size, font).measureText(t).width;
    const ctx = brush(size, font);
    const lettering = ctx.font;
    ctx.canvas.width = Math.ceil((w + 2) * scale);
    ctx.canvas.height = Math.ceil(size * 2 * scale);
    ctx.scale(scale, scale);
    ctx.font = lettering; // resizing the canvas resets it
    ctx.fillStyle = `rgb(${[color.red, color.green, color.blue].map((c) => Math.round(c * 255)).join(',')})`;
    ctx.fillText(t, 0, size * 1.4);
    return { url: ctx.canvas.toDataURL('image/png'), width: ctx.canvas.width / scale, height: ctx.canvas.height / scale };
  };

  let page = doc.addPage([W, H]);
  let y = H - M;

  const width = (s, size, font = regular) => {
    const t = plain(s);
    return isLatin(t) ? font.widthOfTextAtSize(t, size) : brush(size, font).measureText(t).width;
  };
  const text = (s, x, yy, { size = 9, font = regular, color = INK, right = false } = {}) => {
    const t = plain(s);
    const left = right ? x - width(t, size, font) : x;
    if (isLatin(t)) page.drawText(t, { x: left, y: yy, size, font, color });
    else pictures.push({ page, x: left, y: yy - size * 0.6, ...picture(t, size, font, color) });
  };
  const wrap = (s, max, size = 9, font = regular) => {
    const out = [];
    let cur = '';
    for (let word of plain(s).split(' ')) {
      if (cur && width(`${cur} ${word}`, size, font) <= max) { cur += ` ${word}`; continue; }
      if (cur) out.push(cur);
      while (width(word, size, font) > max) {
        let n = word.length - 1;
        while (n > 1 && width(word.slice(0, n), size, font) > max) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      cur = word;
    }
    if (cur) out.push(cur);
    return out;
  };
  const rule = (yy, thickness = 0.7) =>
    page.drawLine({ start: { x: M, y: yy }, end: { x: W - M, y: yy }, thickness, color: LINE });

  // Shop and title
  if (logo) {
    const image = await doc.embedPng(logo);
    const { width: w, height: h } = image.scaleToFit(170, 40);
    page.drawImage(image, { x: M, y: y - h, width: w, height: h });
  } else {
    text(seller.name, M, y - 16, { size: 20, font: bold });
  }
  text('TAX INVOICE', W - M, y - 14, { size: 14, font: bold, right: true });
  text('Original for recipient', W - M, y - 27, { size: 8, color: GREY, right: true });
  y -= 50;
  rule(y);

  // Seller on the left, invoice details on the right
  const colR = 340;
  let yl = y - 15;
  let yr = y - 15;
  text('Sold by', M, yl, { size: 8, color: GREY });
  yl -= 13;
  text(seller.legalName, M, yl, { size: 10, font: bold });
  for (const l of [...wrap(seller.address, colR - M - 24), `GSTIN: ${seller.gstin}`, `State: ${seller.stateName} (${seller.stateCode})`, `${seller.phone}  |  ${seller.email}`]) {
    yl -= 12;
    text(l, M, yl);
  }
  for (const [k, v] of [
    ['Invoice number', order.invoice_number],
    ['Invoice date', day(order.invoice_date)],
    ['Order number', order.order_number],
    ['Order date', day(order.created_at)],
    ['Payment', order.payment_method === 'cod' ? 'Cash on Delivery' : 'Paid online'],
    ...(order.razorpay_payment_id ? [['Payment ID', order.razorpay_payment_id]] : []),
  ]) {
    text(k, colR, yr, { color: GREY });
    text(v, W - M, yr, { font: bold, right: true });
    yr -= 14;
  }
  y = Math.min(yl, yr + 2) - 14;
  rule(y);

  // Customer
  y -= 15;
  text('Bill to / Ship to', M, y, { size: 8, color: GREY });
  text('Place of supply', colR, y, { size: 8, color: GREY });
  y -= 13;
  text(state ? `${state.name} (${state.code})` : order.state, colR, y, { font: bold });
  text('Reverse charge: No', colR, y - 13);
  for (const l of wrap(order.customer_name, colR - M - 24, 10, bold)) { text(l, M, y, { size: 10, font: bold }); y -= 12; }
  for (const l of wrap(`${order.address_line}, ${order.city}, ${state?.name || order.state} - ${order.pincode}`, colR - M - 24)) { text(l, M, y); y -= 12; }
  text(`Phone: ${order.phone}`, M, y);
  y -= 16;

  // Items. Columns are [title, right edge, value]; the name column takes what is left.
  const cols = [
    ['Qty', 262, (l) => String(l.qty)],
    ['Price', 308, (l) => money(l.price)],
    ...(totals.discount ? [['Discount', 352, (l) => (l.discount ? money(l.discount) : '-')]] : []),
    ['Taxable', 402, (l) => money(l.taxable)],
    ...(igst
      ? [['IGST', 484, (l) => `${money(l.igst)} (${l.rate}%)`]]
      : [['CGST', 452, (l) => money(l.cgst), (l) => `${l.rate / 2}%`], ['SGST', 502, (l) => money(l.sgst), (l) => `${l.rate / 2}%`]]),
    ['Amount', W - M - 6, (l) => money(l.amount)],
  ];
  const nameW = 200;
  const tableHead = () => {
    page.drawRectangle({ x: M, y: y - 18, width: W - 2 * M, height: 18, color: HEAD });
    text('Item', M + 6, y - 12, { size: 8, font: bold });
    for (const [title, x] of cols) text(title, x, y - 12, { size: 8, font: bold, right: true });
    y -= 18;
  };
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - M;
    text(`Invoice ${order.invoice_number} (continued)`, M, y - 8, { size: 8, color: GREY });
    y -= 20;
  };
  tableHead();
  for (const l of lines) {
    const name = wrap(l.name, nameW, 8.5);
    const small = [l.sku && `SKU ${l.sku}`, l.hsn && `HSN ${l.hsn}`, l.listPrice && `Bulk price (normal ${money(l.listPrice)})`].filter(Boolean).join('  |  ');
    const h = Math.max(name.length * 11 + (small ? 10 : 0), cols.some((c) => c[3]) ? 21 : 11) + 9;
    if (y - h < M + 30) { newPage(); tableHead(); }
    let yy = y - 13;
    for (const [, x, value, sub] of cols) {
      text(value(l), x, yy, { size: 8.5, right: true });
      if (sub) text(sub(l), x, yy - 10, { size: 7, color: GREY, right: true });
    }
    for (const n of name) { text(n, M + 6, yy, { size: 8.5 }); yy -= 11; }
    if (small) text(small, M + 6, yy, { size: 7, color: GREY });
    y -= h;
    rule(y, 0.5);
  }

  // Totals
  if (y < M + 150) newPage();
  y -= 6;
  for (const [k, v] of [
    ...(totals.discount ? [[`Coupon ${order.coupon_code || ''} discount (already taken off)`, totals.discount]] : []),
    ['Taxable value', totals.taxable],
    ...(igst ? [['IGST', totals.igst]] : [['CGST', totals.cgst], ['SGST', totals.sgst]]),
  ]) {
    y -= 14;
    text(k, 462, y, { color: GREY, right: true });
    text(money(v), W - M - 6, y, { right: true });
  }
  y -= 10;
  page.drawLine({ start: { x: colR, y }, end: { x: W - M, y }, thickness: 0.7, color: LINE });
  y -= 16;
  text('Total (incl. GST)', 462, y, { size: 11, font: bold, right: true });
  text(`Rs. ${money(totals.amount)}`, W - M - 6, y, { size: 11, font: bold, right: true });
  y -= 22;
  for (const l of wrap(`Amount in words: ${amountInWords(totals.amount)}`, W - 2 * M)) { text(l, M, y); y -= 12; }
  if (['cancelled', 'returned'].includes(order.order_status)) {
    y -= 6;
    text(`This order was later ${order.order_status}.`, M, y, { font: bold, color: rgb(0.73, 0.11, 0.11) });
    y -= 12;
  }
  y -= 14;
  text(`Prices include GST. For ${seller.legalName}. This is a computer-generated invoice and needs no signature.`, M, y, { size: 8, color: GREY });
  text(`Thank you for shopping at ${seller.name}  |  ${seller.url.replace(/^https?:\/\//, '')}`, M, y - 12, { size: 8, color: GREY });

  for (const { page: on, url, ...box } of pictures) on.drawImage(await doc.embedPng(url), box);
  return doc.save();
}
