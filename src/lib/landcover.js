// Tree canopy from the USGS Annual NLCD Tree Canopy Cover (30 m, 1985 to the latest year), served by Esri.
// Canopy measures trees directly, so wooded suburban lots read as wooded (a land-cover class map can
// call them "built").
const TCC = 'https://di-nlcd.img.arcgis.com/arcgis/rest/services/USA_NLCD_Annual_LandCover_Tree_Canopy_Cover/ImageServer'
export const COMPARE_YEARS_BACK = 10
let latestYear
async function latest() {
  if (latestYear) return latestYear
  const m = await (await fetch(`${TCC}?f=json`)).json()
  latestYear = new Date(m.timeInfo?.timeExtent?.[1] || Date.now()).getUTCFullYear()
  return latestYear
}
async function meanCanopy(parcel, year) {
  const g = parcel.geometry
  const rings = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat()
  const body = new URLSearchParams({
    f: 'json', geometryType: 'esriGeometryPolygon', geometry: JSON.stringify({ rings, spatialReference: { wkid: 4326 } }),
    pixelSize: JSON.stringify({ x: 30, y: 30, spatialReference: { wkid: 3857 } }),
    renderingRule: JSON.stringify({ rasterFunction: 'None' }), time: `${Date.UTC(year, 0, 1)},${Date.UTC(year, 11, 31)}`,
  })
  const r = await (await fetch(`${TCC}/computeStatisticsHistograms`, { method: 'POST', body })).json()
  const s = r.statistics?.[0]
  if (r.error || s?.mean == null) throw new Error(r.error?.message || 'No canopy data')
  return Math.max(0, Math.min(100, s.mean))
}
/** Average tree canopy (percent) for the latest year and ten years earlier. */
export async function canopyFor(parcel) {
  const year = await latest(), then = year - COMPARE_YEARS_BACK
  const [now, was] = await Promise.all([meanCanopy(parcel, year), meanCanopy(parcel, then).catch(() => null)])
  return { year, pct: now, thenYear: then, was }
}
// map overlay: a green ramp from 10% canopy up; lower values are left clear
const ramp = []
for (let v = 10; v <= 100; v++) {
  const t = (v - 10) / 90
  ramp.push([v, Math.round(150 - 110 * t), Math.round(200 - 85 * t), Math.round(120 - 70 * t)])
}
export const canopyTiles = () => `${TCC}/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image&renderingRule=${encodeURIComponent(JSON.stringify({ rasterFunction: 'Colormap', rasterFunctionArguments: { Colormap: ramp } }))}`
