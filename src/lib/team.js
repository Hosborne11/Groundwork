// Team workspace: for signed-in users, saved parcels, site plans, and library layers come from the
// shared workspace (api/team.js) instead of this browser's storage.
import { useEffect, useMemo } from 'react'
import { getSession, accessToken, AUTH_EVENT, useSession } from './auth'

// Signed in = connected: every signed-in Groundwork user shares one workspace.
export const TEAM_EVENT = AUTH_EVENT
// The server accepts requests up to about 4.5 MB; leave room for the request wrapper.
export const MAX_SHARE_BYTES = 4_000_000

export function getTeam() {
  const s = getSession()
  return s ? { name: s.user?.name, email: s.user?.email } : null
}

async function call(method, kind, { id, body } = {}) {
  const token = await accessToken()
  const qs = new URLSearchParams({ kind, ...(id ? { id } : {}) })
  const r = await fetch(`/api/team?${qs}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify({ kind, ...body }) : undefined,
  })
  let j = null
  try { j = await r.json() } catch { /* not JSON */ }
  if (!r.ok) {
    if (r.status === 404) throw new Error('Team sharing isn’t deployed yet (no /api/team on this site).')
    throw new Error(j?.error || `Team workspace error (${r.status}).`)
  }
  return j
}

export async function teamList(kind) {
  const j = await call('GET', kind)
  return (j.items || []).map((r) => ({ ...r.data, _by: r.updated_by, _updated: r.updated_at }))
}
export async function teamPut(kind, id, data) {
  const { _by, _updated, ...clean } = data || {}
  const size = new Blob([JSON.stringify(clean)]).size
  if (size > MAX_SHARE_BYTES) throw new Error(`Too large to share (${(size / 1e6).toFixed(1)} MB; the limit is 4 MB).`)
  return call('PUT', kind, { body: { id, data: clean } })
}
export const teamRemove = (kind, id) => call('DELETE', kind, { id })

/** The signed-in user ({ name, email } or null), kept current. */
export function useTeam() {
  const s = useSession()
  const name = s?.user?.name, email = s?.user?.email
  return useMemo(() => (email ? { name, email } : null), [name, email])
}

const REFRESH = 'groundwork:team-refresh'
/** Asks every team list to re-read the workspace now. */
export const refreshTeam = () => window.dispatchEvent(new Event(REFRESH))

/** Calls fn now, every `ms`, and when the window regains focus, while `on` is true. */
export function usePoll(on, fn, ms = 60000) {
  useEffect(() => {
    if (!on) return
    fn()
    const t = setInterval(fn, ms)
    window.addEventListener('focus', fn)
    window.addEventListener(REFRESH, fn)
    return () => { clearInterval(t); window.removeEventListener('focus', fn); window.removeEventListener(REFRESH, fn) }
  }, [on]) // eslint-disable-line react-hooks/exhaustive-deps
}
