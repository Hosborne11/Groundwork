// Team workspace: when this browser is connected with the team passcode, saved parcels, site plans,
// and library layers come from the shared workspace (api/team.js) instead of this browser's storage.
import { useEffect, useState } from 'react'

const KEY = 'groundwork:team'
export const TEAM_EVENT = 'groundwork:team-changed'
// The server accepts requests up to about 4.5 MB; leave room for the request wrapper.
export const MAX_SHARE_BYTES = 4_000_000

export function getTeam() {
  try { const t = JSON.parse(localStorage.getItem(KEY) || 'null'); return t?.passcode ? t : null } catch { return null }
}
function setTeam(t) {
  try { t ? localStorage.setItem(KEY, JSON.stringify(t)) : localStorage.removeItem(KEY) } catch { /* storage off */ }
  window.dispatchEvent(new Event(TEAM_EVENT))
}

async function call(method, kind, { id, body, passcode } = {}) {
  const t = passcode ? { passcode } : getTeam()
  if (!t) throw new Error('Not connected to the team workspace.')
  const qs = new URLSearchParams({ kind, ...(id ? { id } : {}) })
  const r = await fetch(`/api/team?${qs}`, {
    method,
    headers: { 'x-team-passcode': t.passcode, ...(body ? { 'Content-Type': 'application/json' } : {}) },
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

/** Checks the passcode against the server, then remembers it in this browser. */
export async function connectTeam(passcode, name) {
  await call('GET', 'saved', { passcode })
  setTeam({ passcode, name: name.trim(), since: Date.now() })
}
export const disconnectTeam = () => setTeam(null)

export async function teamList(kind) {
  const j = await call('GET', kind)
  return (j.items || []).map((r) => ({ ...r.data, _by: r.updated_by, _updated: r.updated_at }))
}
export async function teamPut(kind, id, data) {
  const { _by, _updated, ...clean } = data || {}
  const size = new Blob([JSON.stringify(clean)]).size
  if (size > MAX_SHARE_BYTES) throw new Error(`Too large to share (${(size / 1e6).toFixed(1)} MB; the limit is 4 MB).`)
  return call('PUT', kind, { body: { id, data: clean, by: getTeam()?.name } })
}
export const teamRemove = (kind, id) => call('DELETE', kind, { id })

/** The current team connection ({ passcode, name } or null), kept current. */
export function useTeam() {
  const [team, set] = useState(getTeam)
  useEffect(() => {
    const on = () => set(getTeam())
    window.addEventListener(TEAM_EVENT, on)
    window.addEventListener('storage', on)
    return () => { window.removeEventListener(TEAM_EVENT, on); window.removeEventListener('storage', on) }
  }, [])
  return team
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
