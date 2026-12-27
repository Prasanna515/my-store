import { env as cfEnv } from 'cloudflare:workers';
import { getServiceSupabase } from '../../lib/supabase.js';
import { sendEmail } from '../../lib/email.js';
import { canReview, isToken, needsCheck, reviewItems } from '../../lib/reviews.js';
import { esc, siteOf, siteSender } from '../../lib/tracking.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
}

// Only someone holding the order's random track_token (from our email or their account) can review it,
// so every review is from a real buyer.
async function findOrder(supabase, token) {
  if (!isToken(token)) return null;
  const { data, error } = await supabase
    .from('orders')
    .select('id,order_number,customer_name,order_status,payment_status,site')
    .eq('track_token', token)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function GET({ url }) {
  try {
    const supabase = getServiceSupabase();
    const order = await findOrder(supabase, url.searchParams.get('t'));
    if (!order) return json(404, { error: 'This review link is not valid.' });
    if (!canReview(order)) return json(409, { error: 'You can write a review after the order is delivered.' });
    const [items, { data: reviews, error }] = await Promise.all([
      reviewItems(supabase, order.id),
      supabase.from('product_reviews').select('product_id,rating,comment,reviewer_name').eq('order_id', order.id),
    ]);
    if (error) throw error;
    return json(200, {
      order_number: order.order_number,
      name: reviews[0]?.reviewer_name || (order.customer_name || '').trim().split(/\s+/)[0].slice(0, 40),
      items: items.map((i) => ({
        product_id: i.product_id,
        name: i.name,
        image_url: i.products?.image_url,
        review: reviews.find((r) => r.product_id === i.product_id) || null,
      })),
    });
  } catch (e) {
    console.log('Review page failed:', e?.message);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
}

export async function POST({ request }) {
  try {
    const body = await request.json().catch(() => ({}));
    const rating = Number(body.rating);
    const comment = String(body.comment ?? '').trim();
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return json(400, { error: 'Please choose 1 to 5 stars.' });
    if (!name || name.length > 40) return json(400, { error: 'Please enter a name of up to 40 letters.' });
    if (comment.length > 1000) return json(400, { error: 'Please keep the review under 1000 letters.' });

    const supabase = getServiceSupabase();
    const order = await findOrder(supabase, body.t);
    if (!order || !canReview(order)) return json(404, { error: 'This order cannot be reviewed.' });
    const item = (await reviewItems(supabase, order.id)).find((i) => i.product_id === Number(body.product_id));
    if (!item) return json(404, { error: 'This item is not in your order.' });

    const { data: old, error: oldErr } = await supabase
      .from('product_reviews')
      .select('status')
      .eq('order_id', order.id)
      .eq('product_id', item.product_id)
      .maybeSingle();
    if (oldErr) throw oldErr;
    // Editing does not bring back a review the owner has hidden.
    const status = old?.status === 'hidden' ? 'hidden' : needsCheck(`${name} ${comment}`) ? 'held' : 'published';

    const { error } = await supabase.from('product_reviews').upsert(
      {
        order_id: order.id,
        product_id: item.product_id,
        site: siteOf(order).key,
        rating,
        comment: comment || null,
        reviewer_name: name,
        status,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'order_id,product_id' }
    );
    if (error) throw error;

    const adminEmail = (cfEnv.ADMIN_NOTIFY_EMAIL || '').trim();
    // Told about a new review, and about an edit that now needs checking.
    if (adminEmail && (!old || (status === 'held' && old.status !== 'held'))) {
      await sendEmail({
        to: adminEmail,
        from: siteSender(order),
        subject: `${rating}★ review: ${item.name}`,
        html: `<p><b>${rating} of 5 stars</b> from ${esc(name)} (${esc(order.order_number)})<br/>${esc(item.name)}</p>
          <p style="white-space:pre-line">${esc(comment) || '(no text)'}</p>
          <p>${status === 'held' ? 'It has a link, email or phone number, so it is NOT shown yet. Show or hide it' : 'It is on the product page now. See all reviews'} here: <a href="${siteOf(order).url}/admin/reviews">Admin, reviews</a></p>`,
      });
    }
    return json(200, { message: status === 'published' ? 'Thank you! Your review is on the product page.' : 'Thank you! We will check your review shortly.' });
  } catch (e) {
    console.log('Review save failed:', e?.message);
    return json(500, { error: 'Could not save your review. Please try again.' });
  }
}
