// Historical imagery from Esri World Imagery Wayback: one release per year since 2014, labeled with
// the date the imagery at a location was actually captured (releases often reuse older imagery).
const CONFIG = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json'
let cache
/** Latest release in each year: [{ year, date, tiles, meta }] oldest first. */
export async function releasesByYear() {
  if (cache) return cache
  const w = await (await fetch(CONFIG)).json()
  const all = Object.values(w).map((v) => ({ date: v.itemTitle.match(/(\d{4}-\d{2}-\d{2})/)?.[1], tiles: v.itemURL, meta: v.metadataLayerUrl })).filter((r) => r.date)
  const byYear = new Map()
  for (const r of all) { const y = +r.date.slice(0, 4); if (!byYear.has(y) || byYear.get(y).date < r.date) byYear.set(y, { year: y, ...r }) }
  cache = [...byYear.values()].sort((a, b) => a.year - b.year)
  return cache
}
/** Capture date of the release's sharpest imagery at a point, e.g. "Oct 2017". */
export async function captureDate(release, [lng, lat]) {
  const hits = await Promise.all([2, 3, 4, 5, 6].map(async (i) => {
    try {
      const q = new URLSearchParams({ f: 'json', geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'SRC_DATE2,NICE_DESC', returnGeometry: 'false' })
      const a = (await (await fetch(`${release.meta}/${i}/query?${q}`)).json()).features?.[0]?.attributes
      return a?.SRC_DATE2 ? { i, date: a.SRC_DATE2, source: a.NICE_DESC } : null
    } catch { return null }
  }))
  const best = hits.find(Boolean)
  return best ? { label: new Date(best.date).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }), source: best.source } : null
}
/** MapLibre tile template for a release. */
export const waybackTiles = (r) => r.tiles.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}')
