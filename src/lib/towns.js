import * as turf from '@turf/turf'
import { getJSON } from './gis'
import { tigerStreets, frontageFrom } from './indianTrail'

// City of Concord's own zoning layer: case numbers (CASE_), acres, and prior zoning (OLDZONING)
const CONCORD_ZONING = '/gis/concord/Zoning/FeatureServer/10'
// City of Monroe zoning in Union County's town layers: conditional districts appear only as "CD"
const MONROE_ZONING = '/gis/union/UNION_COUNTY_LAYERS/MapServer/180'

const padded = (parcel, feet) => {
  const [w, s, e, n] = turf.bbox(parcel)
  const dLat = feet / 364000, dLng = dLat / Math.cos((((s + n) / 2) * Math.PI) / 180)
  return [w - dLng, s - dLat, e + dLng, n + dLat].join(',')
}
const nearPoint = (c) => ({ geometry: `${c[0]},${c[1]}`, geometryType: 'esriGeometryPoint', inSR: 4326, distance: 5, units: 'esriSRUnit_StatuteMile', spatialRel: 'esriSpatialRelIntersects' })
const ok = (r) => (r.status === 'fulfilled' && !r.value?.error ? r.value : null)
const yearOf = (t) => {
  const ys = [...String(t || '').matchAll(/(?:19|20)\d{2}|-(\d{2})(?=\D|$)/g)].map((m) => (m[1] ? 2000 + Number(m[1]) : Number(m[0])))
  return ys.length ? Math.max(...ys.filter((y) => y <= new Date().getFullYear())) : null
}

/** Adjoining zoning from a polygon layer, excluding the parcel's own footprint. */
function neighborsFrom(features, field, parcel) {
  const nbr = new Set()
  for (const f of features) {
    const d = String(f.attributes[field] || '').trim()
    if (!d || !f.geometry?.rings?.length) continue
    const poly = turf.polygon(f.geometry.rings)
    if (turf.booleanPointInPolygon(turf.pointOnFeature(poly), parcel) && turf.area(poly) <= turf.area(parcel) * 1.05) continue
    nbr.add(d)
  }
  return [...nbr].sort()
}

/**
 * Concord: approved conditional-district rezonings to the same district (e.g. RV-CD) within 5 miles,
 * with case number, acres, and prior zoning, from the city's zoning map. Older "-CU" conditional-use
 * districts count too.
 */
export async function concordApprovalContext(parcel, code) {
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const where = `ZONINGCODE IN ('${code}-CD','${code}-CU')`
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${CONCORD_ZONING}/query`, { ...nearPoint(c), where, outFields: 'ZONINGCODE,CASE_,acres,OLDZONING', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${CONCORD_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZONINGCODE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  // one row per case: the map can split a case into several pieces; unnumbered slivers are dropped
  const byCase = new Map()
  for (const f of (ok(near)?.features || []).filter((x) => x.geometry?.rings?.length)) {
    const a = f.attributes
    const shape = turf.polygon(f.geometry.rings)
    const caseNo = String(a.CASE_ || '').trim()
    const acres = a.acres || turf.area(shape) / 4046.86
    const key = caseNo || `piece-${byCase.size}`
    const cur = byCase.get(key)
    if (cur) { cur.acres += acres; cur.pieces.push(shape); continue }
    byCase.set(key, { caseNo, code: a.ZONINGCODE, from: String(a.OLDZONING || '').trim() || null, acres, pieces: [shape] })
  }
  const precedents = [...byCase.values()].filter((x) => x.caseNo || x.acres >= 0.5).map((x) => {
    const shape = x.pieces.length === 1 ? x.pieces[0] : turf.convex(turf.featureCollection(x.pieces)) || x.pieces[0]
    return {
      petition: x.caseNo || 'Case not listed', requested: x.code, status: 'Approved', decided: null, year: yearOf(x.caseNo),
      acres: x.acres, lots: null, from: x.from, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape,
    }
  }).filter((p) => !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZONINGCODE', parcel)
  const intense = neighbors.filter((d) => /^(RV|RC|R-CO|O-I|B-1|CC|C-1|C-2|I-1|I-2|MX|PUD|PRD|TND)/.test(d))
  return {
    code, town: 'Concord', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense,
    mapOnly: true, failed: [near, roads, zones].filter((r) => !ok(r)).length,
  }
}

/**
 * Monroe: the zoning map marks conditional districts only as "CD", per parcel, with no case number
 * or the district they parallel, so precedents are counts of conditionally zoned parcels nearby.
 */
export async function monroeApprovalContext(parcel, code) {
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const stats = (miles) => getJSON(`${MONROE_ZONING}/query`, {
    ...nearPoint(c), distance: miles, where: "NEW_ZONING = 'CD'",
    outStatistics: JSON.stringify([{ statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' }, { statisticType: 'sum', onStatisticField: 'SHAPE.STArea()', outStatisticFieldName: 'sf' }]), f: 'json',
  })
  const [s2, s5, roads, zones] = await Promise.allSettled([
    stats(2), stats(5), tigerStreets(parcel, 600),
    getJSON(`${MONROE_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'NEW_ZONING', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const row = (r) => ok(r)?.features?.[0]?.attributes
  const cd = { within2: row(s2)?.n || 0, within5: row(s5)?.n || 0, acres5: (row(s5)?.sf || 0) / 43560 } // state plane feet
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'NEW_ZONING', parcel)
  const intense = neighbors.filter((d) => /^(RHD|CD|PUD|OM|NB|GB|GI|HI|DC-MX|DG-MX|CC-MX|RC-MX|MD-MX)/.test(d))
  return {
    code, town: 'Monroe', precedents: [], cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense,
    mapOnly: true, conditionalCounts: cd, failed: [s5, roads, zones].filter((r) => !ok(r)).length,
  }
}

/* ---------- Mecklenburg towns on ArcGIS Online (no proxy needed) ---------- */
const MATTHEWS = 'https://services5.arcgis.com/Ueg5beFsCRb0dUTQ/arcgis/rest/services'
const MATTHEWS_LAYERS = ['Traditional_Residential_Districts', 'Conditional_Only_District', 'Conditional_Districts', 'Traditional_Nonresidential_Districts']
const MINT_HILL = 'https://services5.arcgis.com/4q0H41ETciaWgDNF/arcgis/rest/services/Zoning_Layer/FeatureServer/0'
const atParcel = (parcel) => {
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  return { geometry: `${c[0]},${c[1]}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', returnGeometry: false, f: 'json' }
}
// "R-12(CD)" / "R-12 (CD)" -> base "R-12", conditional true; Mint Hill "R DO-A (CD)" -> "R"
const parseCode = (raw) => {
  const t = String(raw || '').trim()
  const conditional = /\(CD\)|\bCD\b/i.test(t)
  const base = t.replace(/\s*\(CD\)\s*/gi, '').replace(/\s+DO-[AB]\b/gi, '').trim()
  return { raw: t, base, conditional }
}

/** Zoning for a parcel in Matthews or Mint Hill, or null. */
export async function meckTownZoning(parcel) {
  const q = atParcel(parcel)
  const [mt, mh] = await Promise.all([
    Promise.all(MATTHEWS_LAYERS.map((n) => getJSON(`${MATTHEWS}/${n}/FeatureServer/0/query`, { ...q, outFields: 'ZONE_DES' }).catch(() => null))),
    getJSON(`${MINT_HILL}/query`, { ...q, outFields: 'ZoneDes,Petition' }).catch(() => null),
  ])
  const mtHit = mt.map((r) => r?.features?.[0]?.attributes?.ZONE_DES).find(Boolean)
  if (mtHit) return { town: 'Matthews', ...parseCode(mtHit), key: parseCode(mtHit).base.replace(/^RVS$/, 'R-VS') }
  const mhAttrs = mh?.features?.[0]?.attributes
  if (mhAttrs?.ZoneDes) {
    const p = parseCode(mhAttrs.ZoneDes)
    return { town: 'Mint Hill', ...p, key: p.base === 'R' ? 'MH:R' : null, petition: mhAttrs.Petition || null }
  }
  const hv = await huntersvilleZoning(parcel).catch(() => null)
  return hv || meckCountyZoning(parcel).catch(() => null)
}

/** Matthews: approved conditional rezonings to the scenario district (R-x(CD), or R-VS areas). */
export async function matthewsApprovalContext(parcel, code) {
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const isVS = code === 'R-VS'
  const layer = isVS ? 'Conditional_Only_District' : 'Traditional_Residential_Districts'
  const where = isVS ? "ZONE_DES IN ('R-VS','RVS')" : `ZONE_DES LIKE '${code}%(CD)'`
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${MATTHEWS}/${layer}/FeatureServer/0/query`, { ...nearPoint(c), where, outFields: 'ZONE_DES,CaseFile,Date', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    Promise.all(MATTHEWS_LAYERS.map((n) => getJSON(`${MATTHEWS}/${n}/FeatureServer/0/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZONE_DES', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }).catch(() => null)))
      .then((rs) => ({ features: rs.flatMap((r) => r?.features || []) })),
  ])
  const precedents = (ok(near)?.features || []).filter((f) => f.geometry?.rings?.length).map((f) => {
    const a = f.attributes, shape = turf.polygon(f.geometry.rings)
    const caseNo = String(a.CaseFile || '').trim()
    return {
      petition: caseNo || 'Case not listed', requested: a.ZONE_DES, status: 'Approved', decided: null,
      year: a.Date ? new Date(a.Date).getFullYear() : yearOf(caseNo), acres: turf.area(shape) / 4046.86, lots: null, from: null,
      miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape,
    }
  }).filter((p) => p.acres >= 0.5 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZONE_DES', parcel)
  const intense = neighbors.filter((d) => /^(R-9|R-VS|RVS|SRN|C-MF|MUD|R-12MF|R-15MF|B-|O|I-|HUC|ENT|CRC)/.test(d))
  return { code, town: 'Matthews', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}

/** Mint Hill: conditional R rezonings nearby, with petition numbers and rezone dates. */
export async function mintHillApprovalContext(parcel, code) {
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${MINT_HILL}/query`, { ...nearPoint(c), where: "ZoneDes LIKE 'R%(CD)'", outFields: 'ZoneDes,Petition,RezoneDate', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${MINT_HILL}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZoneDes', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const precedents = (ok(near)?.features || []).filter((f) => f.geometry?.rings?.length).map((f) => {
    const a = f.attributes, shape = turf.polygon(f.geometry.rings)
    const caseNo = String(a.Petition || '').trim()
    return {
      petition: caseNo || 'Petition not listed', requested: String(a.ZoneDes || '').trim(), status: 'Approved', decided: null,
      year: a.RezoneDate ? new Date(a.RezoneDate).getFullYear() : yearOf(caseNo), acres: turf.area(shape) / 4046.86, lots: null, from: null,
      miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape,
    }
  }).filter((p) => p.acres >= 0.5 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZoneDes', parcel)
  const intense = neighbors.filter((d) => /\(CD\)|PUD|B-|O-A|I-G|^I\b|R-MH/.test(d))
  return { code, town: 'Mint Hill', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- Huntersville (ArcGIS Online) ---------- */
const HV = 'https://services7.arcgis.com/CADYoH7VVBN3BQHU/arcgis/rest/services'
const HV_ZONING = `${HV}/huntersville_zoning_current/FeatureServer/0`
const HV_ARCHIVE = `${HV}/Archived_Rezonings_v2/FeatureServer/0`
// "NR(TND-O)(CD)" -> { base: 'NR', conditional: true }; Huntersville's "R" is keyed "HV:R"
const hvParse = (raw) => {
  const t = String(raw || '').trim()
  const base = t.split('(')[0].trim()
  return { raw: t, base, conditional: /\(CD\)/i.test(t), key: base === 'R' ? 'HV:R' : base }
}
const hvResult = (r) => {
  const t = String(r || '').trim().toLowerCase()
  return t.startsWith('appr') ? 'Approved' : t.startsWith('den') ? 'Denied' : t.startsWith('with') ? 'Withdrawn' : 'Outcome not recorded'
}

export async function huntersvilleZoning(parcel) {
  const r = await getJSON(`${HV_ZONING}/query`, { ...atParcel(parcel), outFields: 'ZONE_DES,ZONE_PETIT,ETJ' }).catch(() => null)
  const a = r?.features?.[0]?.attributes
  if (!a?.ZONE_DES) return null
  const p = hvParse(a.ZONE_DES)
  return { town: 'Huntersville', ...p, petition: String(a.ZONE_PETIT || '').trim() || null, etj: /etj/i.test(String(a.ETJ || '')) }
}

/** Huntersville: rezonings to the same district nearby, with outcomes from the town's archive. */
export async function huntersvilleApprovalContext(parcel, key) {
  const code = key === 'HV:R' ? 'R' : key
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [arch, cur, record, roads, zones] = await Promise.allSettled([
    getJSON(`${HV_ARCHIVE}/query`, { ...nearPoint(c), where: '1=1', outFields: 'CaseNumber,Year,OldZoning,NewZoning,Result', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    getJSON(`${HV_ZONING}/query`, { ...nearPoint(c), where: "ZONE_DES LIKE '%(CD)%'", outFields: 'ZONE_DES,ZONE_PETIT,REZONE_DAT', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    getJSON(`${HV_ARCHIVE}/query`, { where: '1=1', outFields: 'Result', groupByFieldsForStatistics: 'Result', outStatistics: JSON.stringify([{ statisticType: 'count', onStatisticField: 'FID', outStatisticFieldName: 'n' }]), f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${HV_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZONE_DES', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const toCase = (shape, props) => ({ ...props, acres: turf.area(shape) / 4046.86, lots: null, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape })
  const seen = new Set()
  const precedents = []
  // archive (through 2024): exact district match on any of the new zoning's parts ("HC(CD) & NR")
  for (const f of ok(arch)?.features || []) {
    const a = f.attributes
    if (!f.geometry?.rings?.length) continue
    const parts = String(a.NewZoning || '').split(/&|,|\//).map((x) => hvParse(x).base)
    if (!parts.includes(code)) continue
    const id = String(a.CaseNumber || '').trim()
    if (id && seen.has(id)) continue
    if (id) seen.add(id)
    precedents.push(toCase(turf.polygon(f.geometry.rings), {
      petition: id || 'Case not listed', requested: String(a.NewZoning || '').trim(), status: hvResult(a.Result), decided: null,
      year: Number(a.Year) || yearOf(id), from: String(a.OldZoning || '').trim() || null,
    }))
  }
  // newer conditional rezonings on the current map (2025 on), not already in the archive
  for (const f of ok(cur)?.features || []) {
    const a = f.attributes
    const p = hvParse(a.ZONE_DES)
    const id = String(a.ZONE_PETIT || '').trim()
    if (p.base !== code || !f.geometry?.rings?.length || (id && seen.has(id))) continue
    if (id) seen.add(id)
    precedents.push(toCase(turf.polygon(f.geometry.rings), {
      petition: id || 'Petition not listed', requested: p.raw, status: 'Approved', decided: null,
      year: a.REZONE_DAT ? new Date(a.REZONE_DAT).getFullYear() : yearOf(id), from: null,
    }))
  }
  const near = precedents.filter((p) => p.acres >= 0.5 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  // the town's whole archive: how rezonings have ended
  const tally = {}
  for (const f of ok(record)?.features || []) { const k = hvResult(f.attributes.Result); tally[k] = (tally[k] || 0) + f.attributes.n }
  const recordNote = Object.keys(tally).length
    ? `Huntersville’s rezoning archive (through 2024) records ${['Approved', 'Denied', 'Withdrawn'].filter((k) => tally[k]).map((k) => `${tally[k]} ${k.toLowerCase()}`).join(', ')}${tally['Outcome not recorded'] ? `, plus ${tally['Outcome not recorded']} without an outcome` : ''}.`
    : null
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZONE_DES', parcel)
  const intense = neighbors.filter((d) => /^(NR|TND|TOD|NC|TC|CB|HC|CI|SP|VS)/.test(d))
  return { code, town: 'Huntersville', precedents: near, cityCounts: {}, pending: [], recordNote, frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: false, failed: [arch, cur, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- Mecklenburg County's towns zoning layer (Pineville; Cornelius and Davidson later) ---------- */
const MECK_TOWNS = 'https://meckgis.mecklenburgcountync.gov/server/rest/services/UnincorporatedCountyandTownsZoning/FeatureServer/0'
const MECK_PREFIX = { PINEVILLE: ['Pineville', 'PV:'], CORNELIUS: ['Cornelius', 'CO:'], DAVIDSON: ['Davidson', 'DV:'] }

/** Zoning for a parcel in a town covered only by the county's layer. */
export async function meckCountyZoning(parcel) {
  const r = await getJSON(`${MECK_TOWNS}/query`, { ...atParcel(parcel), outFields: 'zone_des,munic' })
  const a = r?.features?.[0]?.attributes
  const town = MECK_PREFIX[String(a?.munic || '').trim().toUpperCase()]
  if (!a?.zone_des || !town) return null
  const p = parseCode(a.zone_des)
  return { town: town[0], ...p, key: `${town[1]}${p.base}` }
}

export const pinevilleApprovalContext = (parcel, key) => meckTownAreasContext(parcel, key, 'PINEVILLE', /^(R-7|R-MF|RMX|DC|B-|O-|G-I)/)
export const corneliusApprovalContext = (parcel, key) => meckTownAreasContext(parcel, key, 'CORNELIUS', /^(NR|NMX|WMX|TC|VC|HC|BC|CO|IC|CZ)/)

/** Towns on the county layer: areas carrying the scenario district within 5 miles (no case data). */
async function meckTownAreasContext(parcel, key, munic, hot) {
  const code = key.replace(/^[A-Z]{2}:/, '')
  const town = MECK_PREFIX[munic][0]
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${MECK_TOWNS}/query`, { ...nearPoint(c), where: `munic = '${munic}' AND zone_des LIKE '${code}%'`, outFields: 'zone_des', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${MECK_TOWNS}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'zone_des', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const precedents = (ok(near)?.features || []).filter((f) => f.geometry?.rings?.length && parseCode(f.attributes.zone_des).base === code).map((f, i) => {
    const shape = turf.polygon(f.geometry.rings)
    return { petition: `Area zoned ${String(f.attributes.zone_des).trim()}`, requested: String(f.attributes.zone_des).trim(), status: 'On the map', decided: null, year: null,
      acres: turf.area(shape) / 4046.86, lots: null, from: null, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape }
  }).filter((p) => p.acres >= 1 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'zone_des', parcel)
  const intense = neighbors.filter((d) => hot.test(d))
  return { code: key, town, mapName: 'Mecklenburg County’s map', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, zonedAreas: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- Kannapolis (Cabarrus County's town zoning layer 3) ---------- */
const KANNAPOLIS_ZONING = '/gis/cabarrus/OpenData/Zoning_By_Municipalities/MapServer/3'

/** Kannapolis: approved conditional rezonings to the scenario district (e.g. "R8-CZ"), with case numbers and dates. */
export async function kannapolisApprovalContext(parcel, key) {
  const code = key.replace(/^KN:/, '')
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${KANNAPOLIS_ZONING}/query`, { ...nearPoint(c), where: `ZONINGCODE = '${code}-CZ'`, outFields: 'ZONINGCODE,CASE_NUMBE,EFFECTIVE_,ACRES', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${KANNAPOLIS_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZONINGCODE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const byCase = new Map()
  for (const f of (ok(near)?.features || []).filter((x) => x.geometry?.rings?.length)) {
    const a = f.attributes, shape = turf.polygon(f.geometry.rings)
    const id = String(a.CASE_NUMBE || '').trim()
    const k = id || `piece-${byCase.size}`
    const cur = byCase.get(k)
    const acres = Number(a.ACRES) || turf.area(shape) / 4046.86
    if (cur) { cur.acres += acres; cur.pieces.push(shape); continue }
    byCase.set(k, { id, code: a.ZONINGCODE, date: a.EFFECTIVE_, acres, pieces: [shape] })
  }
  const precedents = [...byCase.values()].filter((x) => x.id || x.acres >= 0.5).map((x) => {
    const shape = x.pieces.length === 1 ? x.pieces[0] : turf.convex(turf.featureCollection(x.pieces)) || x.pieces[0]
    const year = x.date ? new Date(x.date).getFullYear() : yearOf(x.id)
    return { petition: x.id || 'Case not listed', requested: x.code, status: 'Approved', decided: null, year: Number.isFinite(year) ? year : null,
      acres: x.acres, lots: null, from: null, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape }
  }).filter((p) => !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZONINGCODE', parcel)
  const intense = neighbors.filter((d) => /^(R6|R7|R8|R18|PD|C|MX|O|I)/.test(d))
  return { code: key, town: 'Kannapolis', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- Harrisburg (Cabarrus County's town zoning layer 2) ---------- */
const HARRISBURG_ZONING = '/gis/cabarrus/OpenData/Zoning_By_Municipalities/MapServer/2'

/** Harrisburg: areas zoned the scenario district nearby (the layer notes case numbers where recorded). */
export async function harrisburgApprovalContext(parcel, key) {
  const code = key.replace(/^HB:/, '')
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${HARRISBURG_ZONING}/query`, { ...nearPoint(c), where: `ZONINGCODE = '${code}'`, outFields: 'ZONINGCODE,CASE_NUMBE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${HARRISBURG_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZONINGCODE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const precedents = (ok(near)?.features || []).filter((f) => f.geometry?.rings?.length).map((f) => {
    const shape = turf.polygon(f.geometry.rings), id = String(f.attributes.CASE_NUMBE || '').trim()
    return { petition: id || `Area zoned ${code}`, requested: code, status: id ? 'Rezoned' : 'On the map', decided: null, year: yearOf(id),
      acres: turf.area(shape) / 4046.86, lots: null, from: null, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape }
  }).filter((p) => p.acres >= 1 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZONINGCODE', parcel)
  const intense = neighbors.filter((d) => /^(RM|RH|PUD|NC|EC|C|MX|I)/.test(d))
  return { code: key, town: 'Harrisburg', mapName: 'Harrisburg’s zoning map', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, zonedAreas: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- Waxhaw (Union County town layer 183; per parcel, no case data) ---------- */
const WAXHAW_ZONING = '/gis/union/UNION_COUNTY_LAYERS/MapServer/183'

/** Waxhaw: parcels already zoned the scenario district nearby (counts and acreage from the server). */
export const waxhawApprovalContext = (parcel, key) => unionZonedContext(parcel, key, { town: 'Waxhaw', layer: WAXHAW_ZONING, field: 'Zoning', code: key.replace(/^WX:/, ''), intense: /^(R4|N|NC|MS|TC|CC|EC)$/ })
export const stallingsApprovalContext = (parcel, key) => unionZonedContext(parcel, key, { town: 'Stallings', layer: '/gis/union/UNION_COUNTY_LAYERS/MapServer/181', field: 'CurrentZon', code: key, intense: /^(SFR-3|MFT|TC|MU|C|I|O)/ })

/** Union County town layers: parcels already zoned the scenario district nearby (no case data). */
async function unionZonedContext(parcel, key, { town, layer, field, code, intense: hot, oid = 'OBJECTID', area = 'SHAPE.STArea()', sqftPerUnit = 1, filter = '' }) {
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const stats = (miles) => getJSON(`${layer}/query`, {
    ...nearPoint(c), distance: miles, where: `${field} = '${code}'${filter ? ` AND ${filter}` : ''}`,
    outStatistics: JSON.stringify([{ statisticType: 'count', onStatisticField: oid, outStatisticFieldName: 'n' }, { statisticType: 'sum', onStatisticField: area, outStatisticFieldName: 'sf' }]), f: 'json',
  })
  const [s2, s5, roads, zones] = await Promise.allSettled([
    stats(2), stats(5), tigerStreets(parcel, 600),
    getJSON(`${layer}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: field, returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const row = (r) => ok(r)?.features?.[0]?.attributes
  const zoned = { within2: row(s2)?.n || 0, within5: row(s5)?.n || 0, acres5: ((row(s5)?.sf || 0) * sqftPerUnit) / 43560 }
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], field, parcel)
  const intense = neighbors.filter((d) => hot.test(d))
  return { code: key, town, precedents: [], cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, zonedParcels: zoned, failed: [s5, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- York County, SC (unincorporated): county zoning layer with conditional flags and cases ---------- */
const YORK_ZONING = `/gis/yorksc/${encodeURIComponent('York County Zoning (regions)')}/FeatureServer/0`

/** York County: conditional rezonings to the scenario district nearby, with case numbers where recorded. */
export async function yorkCountyApprovalContext(parcel, key) {
  const code = key.replace(/^YC:/, '')
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${YORK_ZONING}/query`, { ...nearPoint(c), where: `zone = '${code}' AND ConditionalZoning = 1`, outFields: 'zone,ConditionalZoning,RezoningCaseNumber', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${YORK_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'zone', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const precedents = (ok(near)?.features || []).filter((f) => f.geometry?.rings?.length).map((f) => {
    const shape = turf.polygon(f.geometry.rings), id = String(f.attributes.RezoningCaseNumber || '').trim()
    const yy = id.match(/^(\d{2})-\d+/) // York writes cases as YY-NN ("15-35" is 2015)
    return { petition: id || 'Case not listed', requested: `${code} (conditional)`, status: 'Approved', decided: null, year: yy ? 2000 + Number(yy[1]) : yearOf(id),
      acres: turf.area(shape) / 4046.86, lots: null, from: null, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape }
  }).filter((p) => p.acres >= 0.5 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'zone', parcel)
  const intense = neighbors.filter((d) => /^(RMX|NC|GC|OI|UD|PD|LI|ID|RC)/.test(d))
  return { code: key, town: 'York County', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- York County towns on ArcGIS Online: Fort Mill and Tega Cay ---------- */
const FORT_MILL_ZONING = 'https://services8.arcgis.com/9DcCkxgoIscCej54/arcgis/rest/services/Town_of_Fort_Mill_Map_WFL1/FeatureServer/7'
const TEGA_CAY_ZONING = 'https://services8.arcgis.com/h9JHFVWvWofKfQhH/arcgis/rest/services/CityofTegaCaySC_Zoning/FeatureServer/0'

/** Zoning for a parcel in Fort Mill or Tega Cay (York County's own layers don't carry them). */
export async function yorkTownZoning(parcel) {
  const q = atParcel(parcel)
  const [fm, tc] = await Promise.all([
    getJSON(`${FORT_MILL_ZONING}/query`, { ...q, outFields: 'Zoning,ZoningDesc' }).catch(() => null),
    getJSON(`${TEGA_CAY_ZONING}/query`, { ...q, outFields: 'ZoningCode' }).catch(() => null),
  ])
  const f = fm?.features?.[0]?.attributes
  if (f?.Zoning?.trim()) { const p = parseCode(f.Zoning); return { town: 'Fort Mill', ...p, key: `FM:${p.base}` } }
  const t = tc?.features?.[0]?.attributes
  if (t?.ZoningCode?.trim()) { const p = parseCode(t.ZoningCode); return { town: 'Tega Cay', ...p, key: p.base.startsWith('PDD') ? 'TC:PDD' : `TC:${p.base}` } }
  return null
}

// Fort Mill: hosted-layer areas are in square meters (Web Mercator), so convert to square feet
export const fortMillApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Fort Mill', layer: FORT_MILL_ZONING, field: 'Zoning', code: key.replace(/^FM:/, ''),
  intense: /^(R-10|R-5|RT-8|GR|PND|MXU|HC|LC|GI|LI)/, oid: 'FID', area: 'Shape__Area', sqftPerUnit: 10.7639,
})

/* ---------- Union County (unincorporated): county layer 190 ---------- */
export const unionCountyApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Union County', layer: '/gis/union/UNION_COUNTY_LAYERS/MapServer/190', field: 'ZONE', code: key.replace(/^UC:/, ''),
  intense: /^(R-10|R-8|R-6|R-4|B-|O-|LI|HI|MX|PUD)/,
})

/* ---------- Iredell County: county and town zoning layers (no case data) ---------- */
const IRE_ZONING = (n) => `/gis/iredell/Data/Zoning/MapServer/${n}`
export const mooresvilleApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Mooresville', layer: IRE_ZONING(3), field: 'ZONING', code: key.replace(/^MV:/, ''),
  intense: /^(RG|TN|TD|DE|CM|CC|HLI|IN|PD)$/, area: 'SHAPE.STArea()',
})
export const troutmanApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Troutman', layer: IRE_ZONING(2), field: 'ZONING', code: key.replace(/^TR:/, ''),
  intense: /^(RT|RM|RMH|NC|CB|OI|HB|IL|LI|IH|HI|MU)$/, area: 'SHAPE.STArea()',
})
export const iredellCountyApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Iredell County', layer: IRE_ZONING(0), field: 'ZONING', code: key.replace(/^IC:/, ''),
  intense: /^(R-12|R-10|R-8|RO|OI|NB|HB|GB|CB|SC|M-|PRD|PUD)/, area: 'SHAPE.STArea()',
})

/* ---------- Catawba and Lincoln counties (no case data) ---------- */
const CATAWBA_ZONING = '/gis/catawba/energov/ugly_map/MapServer/7' // county and towns in one layer
export const catawbaCountyApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Catawba County', layer: CATAWBA_ZONING, field: 'Zoning', code: key.replace(/^CW:/, ''), filter: "District = 'County'",
  intense: /^(R-12|R-10|R-7|O-I|RC|HC|LI|GI|PD|VC|MHP|321)/, area: 'Shape.STArea()',
})
export const hickoryApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Hickory', layer: CATAWBA_ZONING, field: 'Zoning', code: key.replace(/^HK:/, ''), filter: "District = 'Hickory'",
  intense: /^(R-3|R-4|NC|C-|OI|IND|PD|MU)/, area: 'Shape.STArea()',
})
const catawbaTownContext = (town, prefix, intense) => (parcel, key) => unionZonedContext(parcel, key, {
  town, layer: CATAWBA_ZONING, field: 'Zoning', code: key.replace(new RegExp(`^${prefix}:`), ''), filter: `District = '${town}'`, intense, area: 'Shape.STArea()',
})
export const newtonApprovalContext = catawbaTownContext('Newton', 'NW', /^(R-9|R-7|P-1|B-|M-|EM|PD|321)/)
export const conoverApprovalContext = catawbaTownContext('Conover', 'CV', /^(R-9|NR|NC|MX|CC|COI|B-|M-|EM|P-1)/)
export const maidenApprovalContext = catawbaTownContext('Maiden', 'MD', /^(R-11|R-8|C-|M-|O-I|321|CZ)/)
const LINCOLN_ZONING = (n) => `/gis/lincoln/Server_OperationalSP/MapServer/${n}`
export const lincolnCountyApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Lincoln County', layer: LINCOLN_ZONING(25), field: 'ZONECODE', code: key.replace(/^LC:/, ''),
  intense: /^(R-MR|R-MF|O-R|B-|I-|PD-)/,
})
export const lincolntonApprovalContext = (parcel, key) => unionZonedContext(parcel, key, {
  town: 'Lincolnton', layer: LINCOLN_ZONING(23), field: 'ZONECODE', code: key.replace(/^LT:/, ''),
  intense: /^(R-8|RMF|R-O|PRD|N-B|G-B|C-B|CBT|CC|GMC|H-C|O-I|P-B|TID)/,
})

/* ---------- Cabarrus County (unincorporated): county zoning layer ---------- */
const CABARRUS_COUNTY_ZONING = '/gis/cabarrus/opendata/MapServer/35'

/** Zoning for an unincorporated Cabarrus parcel; "-SU"/"-CU" districts are special/conditional use. */
export async function cabarrusCountyZoning(parcel) {
  const r = await getJSON(`${CABARRUS_COUNTY_ZONING}/query`, { ...atParcel(parcel), outFields: 'ZONINGCODE,ZONING_GEN' })
  const raw = String(r?.features?.[0]?.attributes?.ZONINGCODE || '').trim()
  if (!raw) return null
  const base = raw.replace(/-(SU|CU)$/i, '')
  return { town: 'Cabarrus County', raw, base, conditional: /-(SU|CU)$/i.test(raw), key: `CC:${base}` }
}

/** Cabarrus County: areas zoned the scenario district (or its special-use form) nearby. */
export async function cabarrusCountyApprovalContext(parcel, key) {
  const code = key.replace(/^CC:/, '')
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${CABARRUS_COUNTY_ZONING}/query`, { ...nearPoint(c), where: `ZONINGCODE IN ('${code}','${code}-SU','${code}-CU')`, outFields: 'ZONINGCODE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${CABARRUS_COUNTY_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZONINGCODE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const precedents = (ok(near)?.features || []).filter((f) => f.geometry?.rings?.length).map((f) => {
    const shape = turf.polygon(f.geometry.rings), z = String(f.attributes.ZONINGCODE).trim()
    return { petition: `Area zoned ${z}`, requested: z, status: /-(SU|CU)$/.test(z) ? 'Special use' : 'On the map', decided: null, year: null,
      acres: turf.area(shape) / 4046.86, lots: null, from: null, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape }
  }).filter((p) => p.acres >= 1 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZONINGCODE', parcel)
  const intense = neighbors.filter((d) => /^(MDR|HDR|OI|LC|GC|LI|GI)/.test(d))
  return { code: key, town: 'Cabarrus County', mapName: 'Cabarrus County’s zoning map', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, zonedAreas: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}

/* ---------- Rock Hill (York County server's city zoning layer) ---------- */
const ROCK_HILL_ZONING = `/gis/yorksc/${encodeURIComponent('Rock Hill Zoning')}/FeatureServer/0`

/** Rock Hill: areas zoned the scenario district nearby (the layer has no case data). */
export async function rockHillApprovalContext(parcel, key) {
  const code = key.replace(/^RH:/, '')
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const [near, roads, zones] = await Promise.allSettled([
    getJSON(`${ROCK_HILL_ZONING}/query`, { ...nearPoint(c), where: `ZONE = '${code}'`, outFields: 'ZONE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, f: 'json' }),
    tigerStreets(parcel, 600),
    getJSON(`${ROCK_HILL_ZONING}/query`, { geometry: padded(parcel, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ZONE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, f: 'json' }),
  ])
  const precedents = (ok(near)?.features || []).filter((f) => f.geometry?.rings?.length).map((f) => {
    const shape = turf.polygon(f.geometry.rings)
    return { petition: `Area zoned ${code}`, requested: code, status: 'On the map', decided: null, year: null,
      acres: turf.area(shape) / 4046.86, lots: null, from: null, miles: turf.distance(c, turf.pointOnFeature(shape), { units: 'miles' }), shape }
  }).filter((p) => p.acres >= 1 && !turf.booleanPointInPolygon(turf.point(c), p.shape)).sort((a, b) => a.miles - b.miles)
  const { frontage, nearestRoad } = frontageFrom(parcel, ok(roads) || [])
  const neighbors = neighborsFrom(ok(zones)?.features || [], 'ZONE', parcel)
  const intense = neighbors.filter((d) => /^(SF-5|SF-8|SF-A|MFR|MF-15|MX|NO|NC|OI|LC|GC|CC|CI|MUC|DTWN|MP)/.test(d))
  return { code: key, town: 'Rock Hill', mapName: 'Rock Hill’s zoning map', precedents, cityCounts: {}, pending: [], frontage, nearestRoad, neighbors, intenseNeighbors: intense, mapOnly: true, zonedAreas: true, failed: [near, roads, zones].filter((r) => !ok(r)).length }
}