import { useEffect, useState } from 'react'
import { getTeam, teamList, teamPut, teamRemove, TEAM_EVENT } from './team'

/*
 * Saved site plans.
 *
 * Plans live in this browser's local storage, or in the team workspace when this browser is
 * connected with the team passcode (see team.js). Everything else in the app goes through the
 * functions below.
 *
 * Plan shape:
 *   { id, name, description, created, updated,
 *     parcel: { id, county, address, feature },      // the parcel, so a plan can reopen without a search
 *     settings: { mode, mix, reserve, variant },      // layout type, lot mix, pond size, alternate layout
 *     edit: { streets, ponds, parks, depth } | null,  // hand edits, if any
 *     removed: [[lng, lat], ...],                     // lots the user removed
 *     summary: { lots, pass, district, acres } }      // for lists
 */

const KEY = 'groundwork:plans'
const EVENT = 'groundwork:plans-changed'
const emit = () => window.dispatchEvent(new Event(EVENT))

// This browser's own plans (used when not connected to the team workspace)
function readLocal() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] }
}
function writeLocal(plans) {
  try {
    localStorage.setItem(KEY, JSON.stringify(plans))
  } catch {
    throw new Error("This browser couldn't save the plan (storage is full or turned off).")
  }
  emit()
}
export const localPlans = () => readLocal()

// Team workspace plans, cached in memory and refreshed from the server
let teamCache = null
async function readAll() {
  if (!getTeam()) return readLocal()
  if (!teamCache) teamCache = await teamList('plan').catch(() => [])
  return teamCache
}
async function put(plan) {
  if (!getTeam()) { writeLocal([plan, ...readLocal().filter((p) => p.id !== plan.id)]); return }
  await teamPut('plan', plan.id, plan)
  teamCache = [plan, ...(teamCache || []).filter((p) => p.id !== plan.id)]
  emit()
}
/** Re-reads the team workspace's plans (other people's changes). */
export async function refreshPlans() {
  if (!getTeam()) return
  teamCache = await teamList('plan')
  emit()
}
if (typeof window !== 'undefined') window.addEventListener(TEAM_EVENT, () => { teamCache = null; emit() })

const newId = () => `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export async function listPlans(parcelId) {
  const all = [...(await readAll())].sort((a, b) => b.updated.localeCompare(a.updated))
  return parcelId ? all.filter((p) => p.parcel.id === parcelId) : all
}

export async function getPlan(id) {
  return (await readAll()).find((p) => p.id === id) || null
}

/** Creates a plan (no id) or updates one (with id). Returns the saved plan. */
export async function savePlan(plan) {
  const now = new Date().toISOString()
  const existing = plan.id ? await getPlan(plan.id) : null
  const next = existing ? { ...existing, ...plan, updated: now } : { ...plan, id: plan.id || newId(), created: now, updated: now }
  await put(next)
  return next
}

export async function renamePlan(id, name, description) {
  const p = await getPlan(id)
  if (!p) return null
  const next = { ...p, name, ...(description !== undefined ? { description } : {}), updated: new Date().toISOString() }
  await put(next)
  return next
}

export async function duplicatePlan(id) {
  const p = await getPlan(id)
  if (!p) return null
  const { id: _old, created, updated, _by, _updated, ...rest } = p
  return savePlan({ ...rest, name: `${p.name} (copy)` })
}

export async function deletePlan(id) {
  if (!getTeam()) { writeLocal(readLocal().filter((p) => p.id !== id)); return }
  await teamRemove('plan', id)
  teamCache = (teamCache || []).filter((p) => p.id !== id)
  emit()
}

/** Live list of plans (for one parcel, or all), kept current as plans change. */
export function usePlans(parcelId) {
  const [plans, setPlans] = useState([])
  useEffect(() => {
    let live = true
    const load = () => listPlans(parcelId).then((p) => { if (live) setPlans(p) })
    load()
    window.addEventListener(EVENT, load)
    window.addEventListener('storage', load) // another tab saved a plan
    return () => { live = false; window.removeEventListener(EVENT, load); window.removeEventListener('storage', load) }
  }, [parcelId])
  return plans
}
