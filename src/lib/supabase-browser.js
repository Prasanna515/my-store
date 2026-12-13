import { createClient } from '@supabase/supabase-js';

let clientPromise;

async function getConfig() {
  const res = await fetch('/api/public-config');
  return res.json();
}

// The login is kept in the browser's localStorage. Some phones/browsers wipe
// that (closing the app, "clear site data", in-app browsers), and www vs
// non-www are separate storage. So we also keep the refresh token in a
// long-lived cookie on the whole domain, and quietly log the customer back in
// from it when localStorage comes up empty.
const RT_COOKIE = 'sb_keep';
const ONE_YEAR = 60 * 60 * 24 * 365;

function cookieDomain() {
  const h = location.hostname;
  if (/^[\d.]+$/.test(h) || h === 'localhost' || h.endsWith('.workers.dev')) return '';
  const parts = h.split('.');
  return parts.length >= 2 ? '; domain=.' + parts.slice(-2).join('.') : '';
}

function readKeepCookie() {
  const m = document.cookie.match(new RegExp('(?:^|; )' + RT_COOKIE + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

function writeKeepCookie(token) {
  const secure = location.protocol === 'https:' ? '; secure' : '';
  if (token) {
    document.cookie = `${RT_COOKIE}=${encodeURIComponent(token)}; path=/; max-age=${ONE_YEAR}; samesite=lax${secure}${cookieDomain()}`;
  } else {
    document.cookie = `${RT_COOKIE}=; path=/; max-age=0; samesite=lax${secure}${cookieDomain()}`;
  }
}

async function makeClient({ url, anonKey }) {
  const supabase = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  // Keep the backup cookie in step with every login, token refresh and logout.
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') writeKeepCookie(null);
    else if (session?.refresh_token) writeKeepCookie(session.refresh_token);
  });

  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      const rt = readKeepCookie();
      if (rt) {
        const { error } = await supabase.auth.refreshSession({ refresh_token: rt });
        if (error) writeKeepCookie(null); // token no longer valid: forget it
      }
    }
  } catch {
    // offline or Supabase unreachable: carry on as a guest for now
  }
  return supabase;
}

// One shared client for the whole page, so a signed-in session is reused for
// every wishlist/order-history/checkout call.
export function getBrowserSupabase() {
  if (!clientPromise) {
    clientPromise = getConfig().then(makeClient);
  }
  return clientPromise;
}
