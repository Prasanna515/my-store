import { getServiceSupabase } from '../../../lib/supabase.js';
import { BRAND } from '../../../lib/brand.js';
import { siteUrl } from '../../../lib/seo.js';
import { JOBS } from '../../../lib/jobs.js';

export const prerender = false;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

// Called by the database timer. The key lives in the job_keys table, which only the server can read.
export async function POST({ request, url }) {
  try {
    const sent = request.headers.get('x-cron-key') || '';
    const supabase = getServiceSupabase();
    const { data, error } = await supabase.from('job_keys').select('key').eq('name', 'cron').maybeSingle();
    if (error) throw error;
    if (!data?.key || sent !== data.key) return json(401, { error: 'Not allowed.' });

    const results = {};
    let failed = false;
    for (const [name, job] of Object.entries(JOBS)) {
      try {
        results[name] = await job(supabase, { site: BRAND.key, origin: siteUrl(url) });
      } catch (e) {
        failed = true;
        console.log(`Job ${name} failed:`, e?.message);
        results[name] = { error: e?.message || 'failed' };
      }
    }
    return json(failed ? 500 : 200, results);
  } catch (e) {
    return json(500, { error: e?.message || 'Something went wrong.' });
  }
}
