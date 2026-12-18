// One address for Google: send any other host (e.g. www.robo9.in, the *.workers.dev address)
// to SITE_URL with a permanent 301, keeping the path and query.
// Only GET/HEAD are redirected so form posts and API calls are never broken.
// Inert while SITE_URL is empty.
import { env as cfEnv } from 'cloudflare:workers';

const clean = (v) => (typeof v === 'string' ? v.trim().replace(/^['"]|['"]$/g, '') : '');

export async function onRequest(context, next) {
  const site = clean(cfEnv?.SITE_URL).replace(/\/+$/, '');
  const { request, url } = context;
  if (site && (request.method === 'GET' || request.method === 'HEAD')) {
    let target;
    try { target = new URL(site); } catch { target = null; }
    if (target && url.host !== target.host && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return new Response(null, {
        status: 301,
        headers: { Location: target.origin + url.pathname + url.search },
      });
    }
  }
  return next();
}
