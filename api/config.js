// What the sign-in screen needs to talk to Supabase Auth. Both values are safe to share publicly.
import { env } from './_lib/supabase.js'

export default function handler(req, res) {
  const e = env()
  res.setHeader('Cache-Control', 'no-store')
  if (!e.url || !e.anonKey || !e.domains.length) return res.status(503).json({ error: 'Sign-in isn’t set up on the server yet.' })
  return res.status(200).json({ url: e.url, anonKey: e.anonKey, domains: e.domains })
}
