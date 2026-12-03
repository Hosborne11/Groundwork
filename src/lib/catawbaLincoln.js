import * as turf from '@turf/turf'
import { getJSON } from './gis'

// Catawba and Lincoln counties, NC: zoning for a parcel, plus Lincoln's 2022 land use plan.

const atPoint = (parcel, outFields) => {
  const [lng, lat] = turf.pointOnFeature(parcel).geometry.coordinates
  return { geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields, returnGeometry: false, f: 'json' }
}
const clean = (v) => (v ?? '').toString().trim()

/* ---------- Catawba County: one layer holds county and town zoning ---------- */
const CATAWBA_ZONING = '/gis/catawba/energov/ugly_map/MapServer/7'
// Catawba County Unified Development Ordinance, Table 44-400-1 (unincorporated districts)
const CATAWBA_COUNTY_NAMES = {
  RCon: 'Rural Conservation', 'R-80': 'Residential', 'R-40': 'Residential', 'R-30': 'Residential', 'R-20': 'Residential',
  'R-15': 'Residential', 'R-12': 'Residential', 'R-10': 'Residential', 'R-7': 'Residential',
  'O-I': 'Office-Institutional', RC: 'Rural Commercial', HC: 'Highway Commercial', LI: 'Light Industrial', GI: 'General Industrial',
  PD: 'Planned Development', VC: 'Village Center', MHP: 'Manufactured Home Park', 'PD-IP': 'Planned Development-Industrial Park',
  '321-ED': '321 Economic Development', '321-ED(MX)': '321 Economic Development Mixed Use',
}
const CITIES = new Set(['Hickory', 'Newton', 'Conover', 'Claremont'])

/** { town, incorporated, code, name, source, conditional, caseNumber } */
export async function catawbaZoning(parcel) {
  const d = await getJSON(`${CATAWBA_ZONING}/query`, atPoint(parcel, 'Zoning,District'))
  const a = d.features?.[0]?.attributes
  const code = clean(a?.Zoning)
  const district = clean(a?.District)
  if (!code) return { town: district && district !== 'County' ? district : 'Catawba County', code: null, name: null, source: null }
  const county = !district || district === 'County'
  const base = code.replace(/-(CD|CZ|SUP|CZO|MHO)$/i, '')
  return {
    town: county ? 'Unincorporated Catawba County' : district, incorporated: !county,
    code, name: county ? CATAWBA_COUNTY_NAMES[base] || CATAWBA_COUNTY_NAMES[code] || null : null,
    source: county ? 'Catawba County' : `${CITIES.has(district) ? 'City' : 'Town'} of ${district}`,
    conditional: /-(CD|CZ|SUP|CZO)$|CZ$/i.test(code), caseNumber: null,
  }
}

/* ---------- Lincoln County: county and Lincolnton layers, with conditional districts on their own layers ---------- */
const LN = '/gis/lincoln/Server_OperationalSP/MapServer'
const LINCOLN = { city: 23, county: 25, munis: 16, landUse: 35 }
// Lincoln County Unified Development Ordinance Article 2, §2.1.1
const LINCOLN_COUNTY_NAMES = {
  'R-R': 'Rural Residential', 'R-T': 'Transitional Residential', 'R-S': 'Residential Suburban', 'R-SF': 'Residential Single Family',
  'R-CR': 'Residential and Commercial Recreational', 'R-20': 'Single-family-20', 'R-14': 'Single-family-14', 'R-MR': 'Mixed Residential',
  'R-MF': 'Multi-family Residential', 'O-R': 'Office Residential', 'B-N': 'Neighborhood Business', 'B-G': 'General Business',
  'I-L': 'Industrial Light', 'I-G': 'Industrial General', 'PD-R': 'Planned Development-Residential', 'PD-C': 'Planned Development-Commercial',
  'PD-I': 'Planned Development-Industrial', 'PD-MU': 'Planned Development-Mixed Use',
}

export async function lincolnZoning(parcel) {
  const f = 'ZONECODE,JURISDICTION,CUSE'
  const [city, county, munis] = await Promise.all(
    [LINCOLN.city, LINCOLN.county].map((id) => getJSON(`${LN}/${id}/query`, atPoint(parcel, f)).catch(() => null))
      .concat(getJSON(`${LN}/${LINCOLN.munis}/query`, atPoint(parcel, 'NAME,TYPE')).catch(() => null)),
  )
  const town = (munis?.features || []).map((x) => x.attributes).find((m) => clean(m.TYPE) === 'City')
  const inside = town ? clean(town.NAME) : null // "Lincolnton", "Lincolnton ETJ", or "Maiden"
  const first = (r) => r?.features?.[0]?.attributes
  const pick = [[first(city), true], [first(county), false]].find(([a]) => clean(a?.ZONECODE))
  if (!pick) return { town: inside || 'Lincoln County', code: null, name: null, source: null, incorporated: !!inside && !/ETJ/.test(inside) }
  const [a, isCity] = pick
  const jur = clean(a.JURISDICTION).toUpperCase()
  const lincolnton = isCity || jur === 'LINCOLNTON'
  const code = clean(a.ZONECODE)
  return {
    town: lincolnton ? 'Lincolnton' : inside && !/Lincolnton/.test(inside) ? inside : 'Unincorporated Lincoln County',
    incorporated: lincolnton && inside === 'Lincolnton', etj: lincolnton && inside !== 'Lincolnton',
    code, name: lincolnton ? null : LINCOLN_COUNTY_NAMES[code] || null,
    source: lincolnton ? 'City of Lincolnton' : 'Lincoln County',
    // CUSE marks conditional use (CU) and conditional (CD) districts
    conditional: /^(CU|CD)$/i.test(clean(a.CUSE)), caseNumber: null,
  }
}

// Lincoln County Blueprint 2043 (adopted 2022) future land use community types; the map stores abbreviations
const LINCOLN_LAND_USE = {
  OS: 'Open Space', RC: 'Rural Crossroads', RL: 'Rural Living', LLR: 'Large-Lot Residential', SC: 'Suburban Commercial Center',
  IC: 'Industrial Center', SO: 'Suburban Office Center', SD: 'Special District', SFN: 'Single-Family Neighborhood',
  WN: 'Walkable Neighborhood', MFN: 'Multifamily Neighborhood', WC: 'Walkable Activity Center',
}
/** Lincoln County Blueprint 2043 land use designation. */
export async function lincolnFutureLandUse(parcel) {
  const d = await getJSON(`${LN}/${LINCOLN.landUse}/query`, atPoint(parcel, 'LUP_2022,Label'))
  const a = d.features?.[0]?.attributes
  const code = clean(a?.LUP_2022) || clean(a?.Label)
  return code ? LINCOLN_LAND_USE[code] || code : null
}

