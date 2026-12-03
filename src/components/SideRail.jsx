import { useEffect, useState } from 'react'
import LayerPanel from './LayerPanel'
import SavedList, { SavedPlans } from './SavedList'
import ZoningKey from './ZoningKey'
import ZoneCode from './ZoneCode'
import OpportunityPanel from './OpportunityPanel'
import TeamPanel from './TeamPanel'
import { loadCharlotteWater } from '../lib/charlotteWater'
import { SOURCE_NOTES } from '../lib/rezonings'

// Simple stroke icons, drawn to match the type weight in the rail.
const ICONS = {
  basemaps: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" /></>,
  explore: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.2" /><circle cx="17" cy="17" r="3.2" /><path d="m19.4 19.4 1.8 1.8" /></>,
  layers: <><path d="M12 3 2.5 8 12 13l9.5-5L12 3z" /><path d="m2.5 12.5 9.5 5 9.5-5" /><path d="m2.5 16.5 9.5 5 9.5-5" /></>,
  saved: <path d="M6 3.5h12v17l-6-4.2-6 4.2v-17z" />,
  rezonings: <><path d="M5 21V4" /><path d="M5 4h11l-2 3.5L16 11H5" /></>,
  sources: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.01" /></>,
  key: <><circle cx="8" cy="15" r="4.5" /><path d="m11.3 11.7 8.2-8.2M16.5 6.5l2.5 2.5M14 9l2 2" /></>,
  opportunity: <><path d="M12 2.5 20.5 7.5v9L12 21.5 3.5 16.5v-9L12 2.5z" /><path d="M12 8.5c1.6 1.4 2.4 2.7 2.4 4a2.4 2.4 0 0 1-4.8 0c0-1.3.8-2.6 2.4-4z" /></>,
  account: <><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20c1.3-3.6 4.1-5.4 7.5-5.4s6.2 1.8 7.5 5.4" /></>,
}
const Icon = ({ name }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONS[name]}
  </svg>
)

const ITEMS = [
  { id: 'basemaps', label: 'Base Maps' },
  { id: 'layers', label: 'Layers' },
  { id: 'explore', label: 'Explore' },
  { id: 'saved', label: 'Saved' },
  { id: 'rezonings', label: 'Rezonings' },
  { id: 'key', label: 'Zoning Key' },
  { id: 'opportunity', label: 'Opportunity' },
  { id: 'sources', label: 'Sources' },
]

export default function SideRail({
  open, setOpen, basemap, setBasemap, layers, setLayers, zoom, lineMinZoom, parcelMinZoom,
  saved, onPickSaved, onRemoveSaved, onOpenPlan, rezonings, county, onPickPetition, opportunity, team, teamError, local,
}) {
  const toggle = (id) => setOpen((cur) => (cur === id ? null : id))

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  return (
    <>
      <nav className="rail" aria-label="Main">
        <div className="rail-mark" aria-hidden="true"><span /></div>
        {ITEMS.map((it) => (
          <button
            key={it.id}
            className={`rail-btn ${open === it.id ? 'on' : ''}`}
            onClick={() => toggle(it.id)}
            aria-expanded={open === it.id}
            aria-controls="flyout"
          >
            <Icon name={it.id} />
            <span>{it.label}</span>
            {it.id === 'saved' && saved.length > 0 && <span className="rail-badge">{saved.length}</span>}
          </button>
        ))}
        <button className={`rail-btn rail-account ${open === 'account' ? 'on' : ''}`} onClick={() => toggle('account')} aria-label="Account" aria-expanded={open === 'account'}>
          <span className="avatar"><Icon name="account" /></span>
        </button>
      </nav>

      {open && open !== 'explore' && (
        <section id="flyout" className="flyout" aria-label={open}>
          <div className="flyout-head">
            <h2>{ITEMS.find((i) => i.id === open)?.label || 'Team workspace'}</h2>
            <button className="close" onClick={() => setOpen(null)} aria-label="Close menu">×</button>
          </div>
          <div className="flyout-body">
            {open === 'basemaps' && <Basemaps basemap={basemap} setBasemap={setBasemap} />}
            {open === 'layers' && <LayerPanel layers={layers} setLayers={setLayers} zoom={zoom} lineMinZoom={lineMinZoom} parcelMinZoom={parcelMinZoom} />}
            {open === 'saved' && <>
              <p className="flyout-note">{team ? `Team workspace · everyone with the passcode sees this list.` : 'Kept in this browser. Connect to the team workspace (Account, bottom left) to share with coworkers.'}{teamError ? ` ${teamError}` : ''}</p>
              <SavedPlans onOpen={onOpenPlan} team={team} /><SavedList saved={saved} onPick={onPickSaved} onRemove={onRemoveSaved} />
            </>}
            {open === 'rezonings' && <Rezonings rezonings={rezonings} county={county} onPick={onPickPetition} />}
            {open === 'key' && <ZoningKey />}
            {open === 'opportunity' && <OpportunityPanel {...opportunity} />}
            {open === 'sources' && <Sources />}
            {open === 'account' && <TeamPanel team={team} teamError={teamError} local={local} />}
          </div>
        </section>
      )}
    </>
  )
}

function Basemaps({ basemap, setBasemap }) {
  const options = [
    { id: 'imagery', name: 'Satellite', note: 'Aerial imagery with road labels' },
    { id: 'streets', name: 'Streets', note: 'Street map, easier to read addresses' },
  ]
  return (
    <div className="basemaps">
      {options.map((o) => (
        <button key={o.id} className={`basemap ${basemap === o.id ? 'on' : ''}`} onClick={() => setBasemap(o.id)} aria-pressed={basemap === o.id}>
          <span className={`basemap-thumb thumb-${o.id}`} aria-hidden="true" />
          <span className="basemap-text"><strong>{o.name}</strong><span>{o.note}</span></span>
        </button>
      ))}
    </div>
  )
}

const COUNTY_ORDER = ['Mecklenburg', 'Cabarrus', 'York', 'Union', 'Iredell', 'Catawba', 'Lincoln']
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '')

function Rezonings({ rezonings, county, onPick }) {
  const [filter, setFilter] = useState(county || 'All')
  const [q, setQ] = useState('')
  // follow the county picker
  useEffect(() => { if (county) setFilter(county) }, [county])

  if (!rezonings) return <p className="muted">Loading rezoning cases…</p>
  const counties = filter === 'All' ? COUNTY_ORDER : [filter]
  const match = (p) => !q || [p.caseNumber, p.title, p.fromZone, p.toZone, p.toName, p.description, p.update].join(' ').toLowerCase().includes(q.toLowerCase())

  return (
    <>
      <div className="chips-row" role="group" aria-label="County">
        {['All', ...COUNTY_ORDER].map((c) => (
          <button key={c} className={`chip-btn ${filter === c ? 'on' : ''}`} onClick={() => setFilter(c)} aria-pressed={filter === c}>{c}</button>
        ))}
      </div>
      <input className="flyout-filter" type="search" placeholder="Filter by case, name, or zoning" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter rezoning cases" />

      {counties.map((c) => {
        const src = rezonings.byCounty[c]
        const list = src.features.map((f) => ({ f, p: f.properties })).filter(({ p }) => match(p))
          .sort((x, y) => (y.p.kind === 'active') - (x.p.kind === 'active') || (y.p.date || 0) - (x.p.date || 0)) // in process first, then newest
        return (
          <section key={c} className="rz-county">
            {filter === 'All' && <h3>{c} County <span>{src.features.length}</span></h3>}
            <p className="flyout-note">{SOURCE_NOTES[c]}</p>
            {src.error && <p className="muted">{src.error}</p>}
            <ul className="petition-list">
              {list.slice(0, filter === 'All' ? 8 : 300).map(({ f, p }) => (
                <li key={p.key}>
                  <div className="pl-row" role="button" tabIndex={0} onClick={() => onPick(f)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick(f))}>
                    <span className="pl-top">
                      <strong>{p.caseNumber}</strong>
                      <span className={`rz-status k-${p.kind}`}>{p.status}</span>
                    </span>
                    <span className="pl-change">
                      {p.county === 'Mecklenburg'
                        ? <><ZoneCode code={p.fromZone} /> → <ZoneCode code={p.toZone} /></>
                        : p.fromZone ? <>{p.fromZone} → {p.toZone}</>
                        : p.toZone ? <>Rezoned to {p.toZone}{p.toName ? ` · ${p.toName}` : ''}{p.conditional ? ' (conditional)' : ''}</>
                        : p.description}
                    </span>
                    <span className="pl-who">
                      {[p.title, p.acres ? `${p.acres.toFixed(1)} ac` : null, fmtDate(p.date)].filter(Boolean).join(' · ')}
                    </span>
                    {p.update && <span className="pl-update">{p.update}</span>}
                  </div>
                </li>
              ))}
              {!list.length && !src.error && <li className="muted">{q ? 'No cases match.' : 'No cases to show.'}</li>}
            </ul>
            {filter === 'All' && list.length > 8 && <button className="link-btn" onClick={() => setFilter(c)}>Show all {list.length} in {c}</button>}
          </section>
        )
      })}
    </>
  )
}

function Sources() {
  const [water, setWater] = useState(null)
  useEffect(() => { loadCharlotteWater().then(setWater) }, [])
  const rows = [
    ['Parcels, owners, values, sales', 'Mecklenburg County (via City of Charlotte GIS), Cabarrus County GIS, York County SC GIS, Union County GIS, Iredell County GIS, Catawba County GIS, Lincoln County GIS', 'Live'],
    ['Zoning', 'City of Charlotte; Cabarrus County for its six towns; York County and City of Rock Hill; Union County and its towns; Iredell County and its towns; Catawba County and its towns; Lincoln County and Lincolnton', 'Live'],
    ['York water and sewer providers', 'York County service area boundaries', 'Live'],
    ['Zoning rules', 'Charlotte UDO Article 4 (Neighborhood 1 districts)', 'Checked October 2026'],
    ['2040 place types', 'Charlotte Future 2040 Policy Map', 'Live'],
    ['Rezoning cases', 'City of Charlotte (in process), York County (approved), City of Concord (through 2024)', 'Live'],
    ['Charlotte water and sewer', 'Charlotte Water statements in rezoning staff analyses, 2022 onward', water?.generated ? `Built ${new Date(water.generated).toLocaleDateString()}` : 'Not loaded'],
    ['Concord water and sewer', 'City of Concord Utilities', 'Live'],
    ['Flood zones', 'FEMA National Flood Hazard Layer', 'Live'],
    ['Soils', 'USDA NRCS Soil Data Access', 'Live'],
    ['Basemaps', 'Esri World Imagery and Street Map', 'Live'],
  ]
  return (
    <>
      <dl className="sources-list">
        {rows.map(([what, who, when]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>{who}<span className="src-when">{when}</span></dd>
          </div>
        ))}
      </dl>
      <p className="flyout-note">Groundwork is a planning tool. Distances, lot counts, and rezoning outlooks are estimates, not survey, engineering, or legal advice.</p>
    </>
  )
}


