// Shared helpers for Groundwork's server functions. People sign in with Supabase Auth in the
// browser (Microsoft, password, or an emailed code); the server checks each request's token.
//   SUPABASE_URL                the Supabase project URL
//   SUPABASE_ANON_KEY           the project's publishable (anon) key, used by the sign-in screen
//   SUPABASE_SERVICE_ROLE_KEY   a secret key (sb_secret_…) or the legacy service_role key; server only
//   ALLOWED_EMAIL_DOMAIN        e.g. sunbeltutilities.com (comma-separate several)

export function env() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, SUPABASE_ANON_KEY: anonKey, ALLOWED_EMAIL_DOMAIN: domains } = process.env
  return {
    url: (url || '').replace(/\/$/, ''), key, anonKey,
    domains: (domains || '').split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean),
    ready: !!(url && key && anonKey && domains),
  }
}

// The secret key (sb_secret_…) goes only in the apikey header; the legacy service_role key is a JWT
// and can also go in Authorization.
export const adminHeaders = (key) => ({ apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) })

export const domainOk = (email, domains) => domains.includes(String(email || '').toLowerCase().split('@')[1] || '')

/** The signed-in Sunbelt user behind a request's access token, or null. */
export async function userFrom(req, e) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return null
  const r = await fetch(`${e.url}/auth/v1/user`, { headers: { apikey: e.key, Authorization: `Bearer ${token}` } })
  if (!r.ok) return null
  const u = await r.json()
  // a company address that's been proven: by Microsoft, by an emailed code, or by a confirmed sign-up
  if (!domainOk(u.email, e.domains) || !u.email_confirmed_at) return null
  const m = u.user_metadata || {}
  return { id: u.id, email: u.email, name: m.full_name || m.name || u.email }
}
