import { useEffect, useState } from 'react'
import { connectTeam, disconnectTeam, teamPut, teamList, refreshTeam } from '../lib/team'
import { localPlans } from '../lib/planStore'

/** Account menu: connect this browser to the team workspace, or move this browser's items into it. */
export default function TeamPanel({ team, teamError, local }) {
  const [name, setName] = useState(team?.name || '')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [mine, setMine] = useState(null) // this browser's items that aren't in the workspace yet
  const [moved, setMoved] = useState(null)

  // count this browser's own saved parcels, plans, and layers not yet in the team workspace
  useEffect(() => {
    if (!team) { setMine(null); return }
    let live = true
    ;(async () => {
      const [saved, layers, ts, tp, tl] = await Promise.all([local.saved(), local.layers().catch(() => []), teamList('saved'), teamList('plan'), teamList('layer')])
      const key = (s) => `${s.feature?.properties?.county || ''}:${s.pin}`
      const have = { saved: new Set(ts.map(key)), plan: new Set(tp.map((p) => p.id)), layer: new Set(tl.map((l) => l.id)) }
      const out = { saved: saved.filter((s) => !have.saved.has(key(s))), plan: localPlans().filter((p) => !have.plan.has(p.id)), layer: layers.filter((l) => !have.layer.has(l.id)) }
      if (live) setMine(out)
    })().catch(() => live && setMine(null))
    return () => { live = false }
  }, [team, moved]) // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async (e) => {
    e.preventDefault()
    if (!name.trim() || !code) { setError('Enter your name and the team passcode.'); return }
    setBusy(true); setError(null)
    try { await connectTeam(code, name) } catch (err) { setError(err.message) }
    setBusy(false)
  }

  const moveMine = async () => {
    setBusy(true); setError(null)
    const failed = []
    for (const s of mine.saved) await teamPut('saved', `${s.feature?.properties?.county || ''}:${s.pin}`, s).catch(() => failed.push(s.owner || s.pin))
    for (const p of mine.plan) await teamPut('plan', p.id, p).catch(() => failed.push(p.name))
    for (const l of mine.layer) await teamPut('layer', l.id, l).catch((err) => failed.push(`${l.name} (${err.message})`))
    setBusy(false)
    setMoved(Date.now())
    refreshTeam()
    if (failed.length) setError(`Couldn't share: ${failed.join('; ')}`)
  }

  if (!team) {
    return (
      <form className="team" onSubmit={connect}>
        <p className="flyout-note">Connect to share saved parcels, site plans, and uploaded layers with everyone at Sunbelt who has the team passcode. Without it, everything stays in this browser only.</p>
        <label className="team-field"><span>Your name</span><input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Shown next to what you save" autoComplete="name" /></label>
        <label className="team-field"><span>Team passcode</span><input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="current-password" /></label>
        {error && <p className="team-error">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Connect'}</button>
      </form>
    )
  }

  const count = mine ? mine.saved.length + mine.plan.length + mine.layer.length : 0
  const list = (n, w) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : null)
  return (
    <div className="team">
      <p className="team-status"><span className="team-dot" /> Connected as <strong>{team.name}</strong></p>
      <p className="flyout-note">Saved parcels, site plans, and Your Library layers are shared with everyone who has the passcode. Changes from coworkers appear within a minute.</p>
      {(teamError || error) && <p className="team-error">{teamError || error}</p>}
      {count > 0 && (
        <div className="team-move">
          <p>This browser also has {[list(mine.saved.length, 'saved parcel'), list(mine.plan.length, 'site plan'), list(mine.layer.length, 'layer')].filter(Boolean).join(', ')} that the team can’t see yet.</p>
          <button className="btn btn-primary" onClick={moveMine} disabled={busy}>{busy ? 'Sharing…' : 'Share them with the team'}</button>
        </div>
      )}
      <button className="btn" onClick={() => { if (window.confirm('Disconnect this browser from the team workspace? Shared items stay in the workspace; this browser goes back to its own saved items.')) disconnectTeam() }}>Disconnect</button>
    </div>
  )
}
