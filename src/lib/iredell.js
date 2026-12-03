import * as turf from '@turf/turf'
import { getJSON } from './gis'

// Iredell County, NC. The county's zoning service carries the county's own zoning plus one
// layer per town; town areas show on the county layer only as placeholders ("MOORVL").
const I = '/gis/iredell/Data'
const ZONING = `${I}/Zoning/MapServer`
const COUNTY = 0
const TOWNS = { Statesville: 1, Troutman: 2, Mooresville: 3, Harmony: 4, 'Love Valley': 5, Davidson: 6 }
const LAND_USE = `${ZONING}/7`
const LIMITS = `${I}/CityLimits/MapServer/0`

// Mooresville Unified Development Ordinance (adopted Oct 7, 2024), Chapter 3
const MOORESVILLE_NAMES = {
  RC: 'Rural Conservation', RLS: 'Residential Limited Service', RLI: 'Residential Low-Intensity', RG: 'Residential General',
  HMV: 'Historic Mill Village', TN: 'Traditional Neighborhood', TD: 'Traditional Downtown', DE: 'Downtown Extension',
  CM: 'Corridor Mixed-Use', CC: 'Community Commercial', HLI: 'Hybrid Light Industrial', IN: 'Industrial', PD: 'Planned Development',
}

// Iredell County district names from its rezoning hearing notices and Land Development Code Chapter 2
const COUNTY_NAMES = {
  RA: 'Residential Agricultural', 'RU-R': 'Rural Residential', RR: 'Resort Residential', 'R-12': 'Single-Family Residential', OI: 'Office-Institutional', 'R-20': 'Single-Family Residential', 'R-10': 'Urban Low Density Residential',
  RO: 'Residential Office', NB: 'Neighborhood Business', HB: 'Highway Business', GB: 'General Business',
  'M-1': 'Light Manufacturing', 'M-2': 'Heavy Manufacturing',
}

const atPoint = (parcel, outFields) => {
  const [lng, lat] = turf.pointOnFeature(parcel).geometry.coordinates
  return { geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields, returnGeometry: false, f: 'json' }
}
const clean = (v) => (v ?? '').toString().trim()
// case numbers, ignoring placeholders like "xxx" or "0"
const caseOf = (v) => (/^(x+|0|none|n\/a)$/i.test(clean(v)) ? null : clean(v) || null)
const titleCase = (s) => clean(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())

// Names from a layer's own map legend ("RS Suburban Residential (RS)" → "Suburban Residential")
const legendCache = {}
function legend(id) {
  if (!legendCache[id]) {
    legendCache[id] = getJSON(`${ZONING}/${id}`, { f: 'json' })
      .then((m) => Object.fromEntries((m.drawingInfo?.renderer?.uniqueValueInfos || []).map((i) => {
        const v = clean(i.value)
        const name = clean(i.label).replace(new RegExp(`^${v.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\s+`), '').replace(/\s*\([^)]*\)\s*$/, '').trim()
        return [v, name && name !== v ? name : null]
      })))
      .catch(() => ({}))
  }
  return legendCache[id]
}

/** { town, incorporated, etj, code, display, name, source, conditional, caseNumber } */
export async function iredellZoning(parcel) {
  const fields = 'ZONING,ZDISPLAY,CUD,CASE_,JURISDIC'
  const [limits, county, ...towns] = await Promise.all([
    getJSON(`${LIMITS}/query`, atPoint(parcel, 'NAME')).catch(() => null),
    getJSON(`${ZONING}/${COUNTY}/query`, atPoint(parcel, `${fields},Code_MUNIS`)).catch(() => null),
    ...Object.values(TOWNS).map((id) => getJSON(`${ZONING}/${id}/query`, atPoint(parcel, fields)).catch(() => null)),
  ])
  const inside = titleCase(limits?.features?.[0]?.attributes?.NAME) || null

  const hits = Object.keys(TOWNS).map((t, i) => ({ town: t, id: TOWNS[t], a: towns[i]?.features?.[0]?.attributes })).filter((h) => clean(h.a?.ZONING))
  const hit = hits.find((h) => h.town === inside) || hits[0]
  if (hit) {
    const a = hit.a, code = clean(a.ZONING), display = clean(a.ZDISPLAY) || code
    const names = hit.town === 'Mooresville' ? MOORESVILLE_NAMES : await legend(hit.id)
    const cud = clean(a.CUD)
    return {
      town: hit.town, incorporated: inside === hit.town, etj: inside !== hit.town,
      code, display, name: names[code] || names[display] || null, source: hit.town === 'Davidson' ? 'Town of Davidson' : `${hit.town === 'Statesville' ? 'City' : 'Town'} of ${hit.town}`,
      conditional: /CZ|CU|CD/i.test(`${cud} ${display}`) || cud === 'Y', caseNumber: caseOf(a.CASE_),
    }
  }
  const c = county?.features?.[0]?.attributes
  const code = clean(c?.ZONING)
  const jur = clean(c?.JURISDIC).toUpperCase()
  if (code && jur === 'IREDELL') {
    const extra = clean(c.Code_MUNIS)
    return {
      town: inside || 'Unincorporated Iredell County', incorporated: false, etj: false, code, display: code, name: COUNTY_NAMES[code] || null, source: 'Iredell County',
      conditional: /CU|CD/i.test(`${extra} ${clean(c.CUD)}`) || /CD$/i.test(code), caseNumber: caseOf(c.CASE_),
    }
  }
  return { town: inside || (jur ? titleCase(jur) : 'Iredell County'), incorporated: !!inside, etj: false, code: null, name: null, source: null }
}

/** Iredell County Horizon 2030 land use plan designation (towns appear as planning areas). */
export async function iredellFutureLandUse(parcel) {
  const d = await getJSON(`${LAND_USE}/query`, atPoint(parcel, 'FUTURE_LANDUSE'))
  return clean(d.features?.[0]?.attributes?.FUTURE_LANDUSE) || null
}
