// Land cover from Esri / Impact Observatory's annual 10 m Sentinel-2 map (2017 to latest year).
const LC = 'https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer'
export const FIRST_YEAR = 2017
export const CLASSES = {
  1: { name: 'Water', color: '#4D8CC4' }, 2: { name: 'Trees', color: '#3E7B4F' }, 4: { name: 'Flooded vegetation', color: '#7AA6A0' },
  5: { name: 'Crops', color: '#D8B656' }, 7: { name: 'Built', color: '#C2564E' }, 8: { name: 'Bare ground', color: '#A89A86' },
  11: { name: 'Grass and pasture', color: '#C9C07E' },
}
let latestYear
async function latest() {
  if (latestYear) return latestYear
  const m = await (await fetch(`${LC}?f=json`)).json()
  latestYear = new Date(m.timeInfo?.timeExtent?.[1] || Date.now()).getUTCFullYear()
  return latestYear
}
async function shares(parcel, year) {
  const g = parcel.geometry
  const rings = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat()
  const body = new URLSearchParams({
    f: 'json', geometryType: 'esriGeometryPolygon', geometry: JSON.stringify({ rings, spatialReference: { wkid: 4326 } }),
    pixelSize: JSON.stringify({ x: 10, y: 10, spatialReference: { wkid: 3857 } }),
    renderingRule: JSON.stringify({ rasterFunction: 'None' }), time: `${Date.UTC(year, 0, 1)},${Date.UTC(year, 11, 31)}`,
  })
  const r = await (await fetch(`${LC}/computeHistograms`, { method: 'POST', body })).json()
  const counts = r.histograms?.[0]?.counts
  if (r.error || !counts) throw new Error(r.error?.message || 'No land cover data')
  const total = counts.reduce((t, c, i) => t + (CLASSES[i] ? c : 0), 0)
  return Object.fromEntries(Object.keys(CLASSES).map((k) => [k, total ? (counts[k] || 0) / total : 0]))
}
/** Shares of each class for the latest year, and how trees and built area changed since 2017. */
export async function landCoverFor(parcel) {
  const year = await latest()
  const [now, then] = await Promise.all([shares(parcel, year), shares(parcel, FIRST_YEAR)])
  const classes = Object.entries(now).map(([k, v]) => ({ id: +k, ...CLASSES[k], pct: v * 100, was: then[k] * 100 })).filter((c) => c.pct >= 0.5 || c.was >= 0.5).sort((a, b) => b.pct - a.pct)
  return { year, first: FIRST_YEAR, classes }
}
/** Map overlay of the latest land cover in Groundwork's palette (the service's default view is its newest year). */
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const COLORMAP = Object.entries(CLASSES).map(([k, c]) => [+k, ...hex(c.color)])
export const landCoverTiles = () => `${LC}/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image&renderingRule=${encodeURIComponent(JSON.stringify({ rasterFunction: 'Colormap', rasterFunctionArguments: { Colormap: COLORMAP } }))}`
