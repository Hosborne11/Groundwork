// Your Library: layers people upload (GeoJSON, KML, zipped shapefiles, CSV points), parsed in the
// browser and kept in this browser's IndexedDB. Nothing is sent to a server.
import * as turf from '@turf/turf'

const DB = 'groundwork-library', STORE = 'layers'
export const PALETTE = ['#E8B04A', '#5AA7E6', '#E06A5F', '#4FAE9B', '#B48EE8', '#D9773E', '#9BC46A', '#E87FB0']

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' })
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
async function tx(mode, fn) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const out = fn(t.objectStore(STORE))
    t.oncomplete = () => resolve(out?.result ?? out)
    t.onerror = () => reject(t.error)
  })
}
export const listLayers = async () => (await tx('readonly', (s) => s.getAll())) || []
export const saveLayer = (layer) => tx('readwrite', (s) => s.put(layer))
export const deleteLayer = (id) => tx('readwrite', (s) => s.delete(id))

/* ---------- parsing ---------- */
const ext = (name) => name.toLowerCase().split('.').pop()

function parseCsv(text) {
  const rows = []
  let row = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') q = false; else cell += ch; continue }
    if (ch === '"') q = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()))
  if (!head) throw new Error('The CSV is empty.')
  const h = head.map((x) => x.trim().toLowerCase())
  const lat = h.findIndex((x) => ['lat', 'latitude', 'y'].includes(x))
  const lon = h.findIndex((x) => ['lon', 'lng', 'long', 'longitude', 'x'].includes(x))
  if (lat < 0 || lon < 0) throw new Error('The CSV needs latitude and longitude columns (named lat and lon, or latitude and longitude).')
  const features = body.map((r) => {
    const y = parseFloat(r[lat]), x = parseFloat(r[lon])
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    return turf.point([x, y], Object.fromEntries(head.map((k, i) => [k.trim(), r[i]])))
  }).filter(Boolean)
  return turf.featureCollection(features)
}

const toCollection = (g) => (g.type === 'FeatureCollection' ? g : g.type === 'Feature' ? turf.featureCollection([g]) : turf.featureCollection([turf.feature(g)]))

/** Reads an uploaded file into a GeoJSON FeatureCollection in WGS84. */
export async function parseFile(file) {
  const e = ext(file.name)
  if (e === 'geojson' || e === 'json') return toCollection(JSON.parse(await file.text()))
  if (e === 'csv') return parseCsv(await file.text())
  if (e === 'kml') {
    const { kml } = await import('@tmcw/togeojson')
    return kml(new DOMParser().parseFromString(await file.text(), 'text/xml'))
  }
  if (e === 'kmz') throw new Error('KMZ files are compressed KML. In Google Earth, save the place as a .kml file instead, then upload that.')
  if (e === 'zip') {
    const shp = (await import('shpjs')).default
    const out = await shp(await file.arrayBuffer())
    const list = Array.isArray(out) ? out : [out]
    return turf.featureCollection(list.flatMap((c) => c.features || []))
  }
  throw new Error('Upload a .geojson, .json, .kml, .csv, or a .zip containing a shapefile (.shp, .dbf, .prj).')
}

/** Validates, trims, and describes parsed data before saving. */
export function prepare(fc, fileName, colorIndex) {
  const features = (fc.features || []).filter((f) => f?.geometry && f.geometry.coordinates?.length !== 0)
  if (!features.length) throw new Error('No mapped features were found in that file.')
  const [w, s, e, n] = turf.bbox(turf.featureCollection(features))
  if (![w, s, e, n].every(Number.isFinite) || Math.abs(w) > 180 || Math.abs(n) > 90) {
    throw new Error('The coordinates aren’t latitude and longitude. For a shapefile, include its .prj file in the zip so it can be converted.')
  }
  const kinds = new Set(features.map((f) => f.geometry.type.replace('Multi', '')))
  const one = features.length === 1
  const label = one ? { Point: 'point', LineString: 'line', Polygon: 'area' } : { Point: 'points', LineString: 'lines', Polygon: 'areas' }
  return {
    id: `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded layer',
    color: PALETTE[colorIndex % PALETTE.length],
    bbox: [w, s, e, n], count: features.length,
    summary: `${features.length.toLocaleString()} ${[...kinds].map((k) => label[k] || 'features').join(' and ')}`,
    added: Date.now(), on: true,
    data: turf.featureCollection(features),
  }
}
