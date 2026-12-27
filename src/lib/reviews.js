// Customer reviews of our own products. Partner (dropship) items are not reviewed: their ids are from
// another table and could match one of ours.
export const isToken = (t) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(t || '');

export const canReview = (order) => order.order_status === 'delivered' && ['paid', 'cod_collected'].includes(order.payment_status);

// The items of an order that can be reviewed, one row for each product.
export async function reviewItems(supabase, orderId) {
  const { data, error } = await supabase
    .from('order_items')
    .select('product_id,name,products(slug,image_url)')
    .eq('order_id', orderId)
    .not('product_id', 'is', null)
    .is('partner_product_id', null)
    .order('id');
  if (error) throw error;
  return [...new Map(data.map((i) => [i.product_id, i])).values()];
}

// Reviews are published at once, good or bad. One with a link, email address or phone number waits
// for the owner, so customers' private details and spam do not go public.
export const needsCheck = (text) => /https?:|www\.|\S@\S|(?:\d[\s-]?){10}/i.test(text);

// { list, count, average } for a product page. A problem here never breaks the page.
export async function productReviews(supabase, productId, site) {
  const { data, error } = await supabase
    .from('product_reviews')
    .select('id,rating,comment,reviewer_name,created_at')
    .eq('product_id', productId)
    .eq('site', site)
    .eq('status', 'published')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) console.log('Reviews failed:', error.message);
  const list = data || [];
  const count = list.length;
  const average = count ? Math.round((list.reduce((s, r) => s + r.rating, 0) / count) * 10) / 10 : 0;
  return { list, count, average };
}
