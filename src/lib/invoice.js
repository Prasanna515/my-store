// Server side of the customer's invoice: gives the order its invoice number and collects what goes on it.
// The PDF itself is drawn in the browser by /invoice (src/pages/invoice.astro).
import { BRAND } from './brand.js';
import { siteOf } from './tracking.js';

// Numbers the invoice if the order has none yet. Returns null when the order cannot be invoiced.
export async function issueInvoice(supabase, orderId) {
  const { data, error } = await supabase.rpc('issue_invoice', { p_order_id: orderId });
  if (error) throw error;
  return data;
}

// Returns { order, items, seller }, or null when the order cannot be invoiced.
export async function invoiceData(supabase, orderId) {
  if (!(await issueInvoice(supabase, orderId))) return null;
  const { data, error } = await supabase
    .from('orders')
    .select(
      'site,order_number,invoice_number,invoice_date,created_at,customer_name,phone,address_line,city,state,pincode,' +
        'discount,coupon_code,shipping_charge,cod_fee,total,payment_method,razorpay_payment_id,order_status'
    )
    .eq('id', orderId)
    .single();
  if (error) throw error;
  const { data: items, error: itemsErr } = await supabase
    .from('order_items')
    .select('sku,name,quantity,unit_price,list_price,gst_rate,hsn_code,partner_product_id')
    .eq('order_id', orderId)
    .order('id');
  if (itemsErr) throw itemsErr;

  const { site: _, ...order } = data;
  const site = siteOf(data);
  return {
    order,
    items,
    seller: {
      name: site.name,
      logo: `/invoice-logo/${site.key}.png`, // both shops' logos are in both sites: either admin opens any order
      url: site.url,
      legalName: BRAND.legalName,
      gstin: BRAND.gstin,
      address: BRAND.address,
      phone: BRAND.phone,
      email: BRAND.email,
      stateCode: BRAND.gstin.slice(0, 2),
      stateName: 'Tamil Nadu',
    },
  };
}
