import { useEffect, useState } from 'react'
import * as turf from '@turf/turf'
import { releasesByYear, captureDate, waybackTiles } from '../lib/wayback'

/** A year slider that swaps the base imagery for an archived year, labeled with its capture date. */
export default function ImageryHistory({ parcel, editor }) {
  const [rels, setRels] = useState(null)
  const [ix, setIx] = useState(null) // null = today's imagery
  const [cap, setCap] = useState(null)
  const [err, setErr] = useState(false)

  useEffect(() => { releasesByYear().then(setRels).catch(() => setErr(true)) }, [])
  const rel = rels && ix != null ? rels[ix] : null
  useEffect(() => {
    editor?.showImagery?.(rel ? waybackTiles(rel) : null)
    setCap(null)
    if (!rel) return
    let live = true
    captureDate(rel, turf.pointOnFeature(parcel).geometry.coordinates).then((c) => live && setCap(c || false))
    return () => { live = false }
  }, [rel, parcel, editor])
  useEffect(() => () => editor?.showImagery?.(null), [editor])

  if (err) return <p className="pending">The imagery archive didn’t respond. Try again shortly.</p>
  if (!rels) return <p className="pending">Loading the imagery archive…</p>
  const first = rels[0].year, last = rels[rels.length - 1].year
  return (
    <div className="history">
      <div className="history-head">
        <strong>{rel ? rel.year : 'Today'}</strong>
        <span>{rel ? (cap ? `Imagery captured ${cap.label}${cap.source ? ` · ${cap.source}` : ''}` : cap === false ? 'Capture date not recorded here' : 'Finding the capture date…') : 'Current base imagery. Drag back to see the site in earlier years.'}</span>
      </div>
      <input type="range" min={0} max={rels.length} step={1} value={ix == null ? rels.length : ix}
        aria-label="Imagery year" onChange={(e) => { const v = +e.target.value; setIx(v === rels.length ? null : v) }} />
      <div className="history-scale"><span>{first}</span><span>Today</span></div>
      {rel && <button className="link-btn" onClick={() => setIx(null)}>Back to today’s imagery</button>}
      <p className="note">Esri World Imagery Wayback. A year’s release can reuse older imagery, so the capture date is what matters.</p>
    </div>
  )
}
