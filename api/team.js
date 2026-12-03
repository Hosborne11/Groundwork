// Team workspace API (Vercel serverless function). Everyone with the team passcode shares one set of
// saved parcels, site plans, and library layers, stored in a Supabase table.
//
// Vercel environment variables (Project → Settings → Environment Variables):
//   SUPABASE_URL                 e.g. https://abcd1234.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    Supabase → Project Settings → API → service_role (keep secret)
//   TEAM_PASSCODE                the passcode coworkers type into Groundwork
// The table is created by docs/team-setup.sql.

const KINDS = new Set(['saved', 'plan', 'layer'])

export default async function handler(req, res) {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, TEAM_PASSCODE: pass } = process.env
  res.setHeader('Cache-Control', 'no-store')
  if (!url || !key || !pass) return res.status(503).json({ error: 'Team sharing isn’t set up on the server yet.' })
  if ((req.headers['x-team-passcode'] || '') !== pass) return res.status(401).json({ error: 'That passcode isn’t right.' })

  const kind = String(req.query.kind || req.body?.kind || '')
  if (!KINDS.has(kind)) return res.status(400).json({ error: 'Unknown item type.' })
  const table = `${url.replace(/\/$/, '')}/rest/v1/gw_items`
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  const enc = encodeURIComponent

  try {
    if (req.method === 'GET') {
      const r = await fetch(`${table}?kind=eq.${enc(kind)}&select=id,data,updated_at,updated_by&order=updated_at.desc&limit=5000`, { headers })
      if (!r.ok) throw new Error(await r.text())
      return res.status(200).json({ items: await r.json() })
    }
    if (req.method === 'PUT') {
      const { id, data, by } = req.body || {}
      if (!id || data == null) return res.status(400).json({ error: 'Missing id or data.' })
      const row = { kind, id: String(id), data, updated_at: new Date().toISOString(), updated_by: by ? String(by).slice(0, 60) : null }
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
