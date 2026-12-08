// Team workspace API (Vercel serverless function). Everyone signed in to Groundwork shares one set
// of saved parcels, site plans, and library layers, stored in a Supabase table (docs/team-setup.sql).
// Settings are described in _lib/supabase.js.
import { env, adminHeaders, userFrom } from './_lib/supabase.js'

const KINDS = new Set(['saved', 'plan', 'layer'])

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  const e = env()
  if (!e.ready) return res.status(503).json({ error: 'Team sharing isn’t set up on the server yet.' })
  const user = await userFrom(req, e).catch(() => null)
  if (!user) return res.status(401).json({ error: 'Sign in again to use the team workspace.' })

  const kind = String(req.query.kind || req.body?.kind || '')
  if (!KINDS.has(kind)) return res.status(400).json({ error: 'Unknown item type.' })
  const table = `${e.url}/rest/v1/gw_items`
  const headers = adminHeaders(e.key)
  const enc = encodeURIComponent

  try {
    if (req.method === 'GET') {
      const r = await fetch(`${table}?kind=eq.${enc(kind)}&select=id,data,updated_at,updated_by&order=updated_at.desc&limit=5000`, { headers })
      if (!r.ok) throw new Error(await r.text())
      return res.status(200).json({ items: await r.json() })
    }
    if (req.method === 'PUT') {
      const { id, data } = req.body || {}
      if (!id || data == null) return res.status(400).json({ error: 'Missing id or data.' })
      const row = { kind, id: String(id), data, updated_at: new Date().toISOString(), updated_by: user.name.slice(0, 60) }
      const r = await fetch(`${table}?on_conflict=kind,id`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(row) })
      if (!r.ok) throw new Error(await r.text())
      return res.status(200).json({ ok: true, updated_at: row.updated_at })
    }
    if (req.method === 'DELETE') {
      const id = String(req.query.id || '')
      if (!id) return res.status(400).json({ error: 'Missing id.' })
      const r = await fetch(`${table}?kind=eq.${enc(kind)}&id=eq.${enc(id)}`, { method: 'DELETE', headers })
      if (!r.ok) throw new Error(await r.text())
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed.' })
  } catch (e) {
    return res.status(502).json({ error: `Storage error: ${String(e.message || e).slice(0, 300)}` })
  }
}
