import { useState } from 'react'
import { usePlans, deletePlan } from '../lib/planStore'

function toCSV(saved) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['County', 'Parcel', 'Owner', 'Address', 'Acres', 'Value', 'Mailing address', 'Saved']
  const rows = saved.map((s) => {
    const p = s.feature.properties
    return [p.county, s.pin, s.owner, p.address, Number(s.acres || 0).toFixed(2), p.assessed ?? '', p.mail, new Date(s.savedAt).toLocaleDateString()]
  })
  return [head, ...rows].map((r) => r.map(esc).join(',')).join('\n')
}

export default function SavedList({ saved, onPick, onRemove }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCSV(saved)], { type: 'text/csv' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'groundwork-saved-parcels.csv' })
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="saved-list">
      {saved.length > 0 && (
        <div className="saved-head">
          <span className="muted-inline">{saved.length} parcel{saved.length === 1 ? '' : 's'}</span>
          <button className="btn" onClick={download}>Export CSV</button>
        </div>
      )}
      {saved.length === 0 && <p className="muted">Click a parcel, then choose Save parcel to build a list here.</p>}
      <ul>
        {saved.map((s) => (
          <li key={s.pin}>
            <button className="saved-item" onClick={() => onPick(s)}>
              <span className="r-owner">{s.owner}</span>
              <span className="r-meta">{Number(s.acres || 0).toFixed(2)} ac · {s.feature.properties.county} {s.pin}{s._by ? ` · ${s._by}` : ''}</span>
            </button>
            <button className="remove" onClick={() => onRemove(s.pin)} aria-label={`Remove ${s.owner}`}>×</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Every saved site plan, across parcels. */
export function SavedPlans({ onOpen, team }) {
  const plans = usePlans()
  const [linked, setLinked] = useState(null)
  const copyLink = async (p) => {
    const url = `${location.origin}/?plan=${encodeURIComponent(p.id)}`
    try { await navigator.clipboard.writeText(url); setLinked(p.id); setTimeout(() => setLinked(null), 1800) } catch { window.prompt('Copy this link:', url) }
  }
  if (!plans.length) return null
  return (
    <div className="saved-plans">
      <div className="saved-head"><span className="muted-inline">{plans.length} site plan{plans.length === 1 ? '' : 's'}</span></div>
      <ul>
        {plans.map((p) => (
          <li key={p.id}>
            <button className="saved-item" onClick={() => onOpen(p)}>
              <span className="r-owner">{p.name}</span>
              <span className="r-meta">{[p.parcel.address, p.summary && `${p.summary.lots} lots`, new Date(p.updated).toLocaleDateString(), p._by && `by ${p._by}`].filter(Boolean).join(' · ')}</span>
            </button>
            {team && <button className="remove link" onClick={() => copyLink(p)} title="Copy a link that opens this plan (coworkers need the team passcode)">{linked === p.id ? '✓' : 'Link'}</button>}
            <button className="remove" onClick={() => { if (window.confirm(`Delete "${p.name}"? This can't be undone.`)) deletePlan(p.id) }} aria-label={`Delete ${p.name}`}>×</button>
          </li>
        ))}
      </ul>
      <div className="saved-divider">Parcels</div>
    </div>
  )
}
