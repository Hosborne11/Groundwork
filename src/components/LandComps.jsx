import { useEffect, useMemo, useState } from 'react'
import * as turf from '@turf/turf'

const usd = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : `$${Math.round(n).toLocaleString()}`)
const perAc = (n) => `${usd(n)}/ac`
const month = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null }

/** Nearby vacant-land sales: median price per acre, a spread strip, and the sales list. */
export default function LandComps({ state, acres, editor }) {
  const [sort, setSort] = useState('near')
  const [similar, setSimilar] = useState(acres >= 1) // acreage compares against acreage, not finished lots
  const [resOnly, setResOnly] = useState(true) // residential and farm land, not commercial or multifamily sites
  const [showAll, setShowAll] = useState(false)
  const [hover, setHover] = useState(null)
  const data = state.status === 'done' ? state.value : null

  const sales = useMemo(() => {
    if (!data) return []
    let s = data.sales
    if (resOnly && data.typed) s = s.filter((x) => x.kind === 'res')
    if (similar && acres) s = s.filter((x) => x.acres >= acres / 2 && x.acres <= acres * 2)
    const by = { near: (a, b) => a.miles - b.miles, recent: (a, b) => b.date - a.date, price: (a, b) => b.perAc - a.perAc }[sort]
    return [...s].sort(by)
  }, [data, sort, similar, resOnly, acres])
  const med = median(sales.map((s) => s.perAc))

  // sale points on the map while this section is open
  useEffect(() => {
    if (!editor?.showComps) return
    editor.showComps(data ? turf.featureCollection(sales.map((s, i) => turf.point(s.pt, { label: perAc(s.perAc), hot: hover === i }))) : null)
  }, [editor, data, sales, hover])
  useEffect(() => () => editor?.showComps?.(null), [editor])

  if (state.status === 'loading') return <p className="pending">Looking up land sales…</p>
  if (state.status === 'error') return <p className="pending">The county’s sales records didn’t respond. Try again shortly.</p>
  if (!data) return <p className="pending">Sales records for this county aren’t available.</p>

  const vals = sales.map((s) => s.perAc)
  const lo = Math.log10(Math.min(...vals, med || 1)), hi = Math.log10(Math.max(...vals, med || 1))
  const x = (v) => (hi > lo ? ((Math.log10(v) - lo) / (hi - lo)) * 100 : 50)
  const list = showAll ? sales : sales.slice(0, 8)

  return (
    <div className="comps">
      {sales.length ? (
        <div className="comps-head">
          <strong>{perAc(med)}</strong>
          <span>median of {sales.length} {resOnly && data.typed ? 'residential ' : ''}vacant-land {sales.length === 1 ? 'sale' : 'sales'} within {data.radius} miles in the last {data.years} years{similar ? ', similar size' : ''}</span>
        </div>
      ) : <p className="pending">No vacant-land sales {similar ? 'of a similar size ' : ''}within {data.radius} miles in the last {data.years} years.</p>}

      {sales.length > 1 && (
        <div className="comps-strip" aria-hidden="true">
          {sales.map((s, i) => <i key={i} className={hover === i ? 'hot' : ''} style={{ left: `${x(s.perAc)}%` }} />)}
          <b style={{ left: `${x(med)}%` }} />
          <span className="lo">{perAc(Math.min(...vals))}</span><span className="hi">{perAc(Math.max(...vals))}</span>
        </div>
      )}

      <div className="comps-tools">
        <div className="seg-mini" role="group" aria-label="Sort sales">
          {[['near', 'Nearest'], ['recent', 'Newest'], ['price', '$/acre']].map(([k, l]) => <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{l}</button>)}
        </div>
        {data.typed && (
          <label className="comps-sim">
            <button type="button" role="switch" aria-checked={resOnly} className={`switch ${resOnly ? 'on' : ''}`} onClick={() => setResOnly((v) => !v)}><i /></button>
            Residential land only
          </label>
        )}
        {acres > 0 && (
          <label className="comps-sim">
            <button type="button" role="switch" aria-checked={similar} className={`switch ${similar ? 'on' : ''}`} onClick={() => setSimilar((v) => !v)}><i /></button>
            Similar size ({(acres / 2).toFixed(acres < 4 ? 1 : 0)}–{(acres * 2).toFixed(acres < 4 ? 1 : 0)} ac)
          </label>
        )}
      </div>

      {sales.length > 0 && (
        <table className="comps-table">
          <thead><tr><th>Price</th><th>Acres</th><th>$/acre</th><th>Sold</th><th>Away</th></tr></thead>
          <tbody>
            {list.map((s, i) => (
              <tr key={`${s.id}${s.date}`} className={hover === i ? 'hot' : ''} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <td>{usd(s.price)}{s.parcels > 1 && <em title={`${s.parcels} parcels on one deed`}> ×{s.parcels}</em>}{!resOnly && s.kind === 'com' && <em className="com" title="Commercial, office, industrial, or multifamily land"> com</em>}</td>
                <td>{s.acres.toFixed(s.acres < 10 ? 2 : 1)}</td>
                <td><strong>{perAc(s.perAc)}</strong></td>
                <td>{month(s.date)}</td>
                <td>{s.miles.toFixed(1)} mi</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sales.length > 8 && <button className="link-btn" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${sales.length}`}</button>}
      <p className="note">County records of vacant parcels that sold. Prices can include deals with unusual terms; parcels on one deed are combined, and deeds that also covered built parcels are left out.{!data.typed ? ' Cabarrus doesn’t record land use, so commercial land sales may be included.' : ''} Not an appraisal.</p>
    </div>
  )
}
