// Comparable land sales: vacant-land sales near a parcel, from each county's parcel records.
// Parcels sold together on one deed are one sale (the counties repeat the full price on each).
import * as turf from '@turf/turf'
import { getJSON } from './gis'

export const RADIUS_MI = 3
export const YEARS_BACK = 3
const MIN_ACRES = 0.25

const centerOf = (g) => {
  const ring = g?.rings?.[0]
  if (!ring?.length) return null
  let x = 0, y = 0
  for (const [a, b] of ring) { x += a; y += b }
  return [x / ring.length, y / ring.length]
}
// land use of a sale: 'res' (residential, farm), 'com' (commercial, office, industrial, multifamily), or 'other'
const kindOf = (desc) => {
  const d = String(desc || '').toUpperCase()
  if (/MULTI ?FAMILY|COMMERC|OFFICE|INDUSTR|WAREHOUSE|STORE|RETAIL|HOTEL|MANUFACT|UTILITY|FILOT|RESTAURANT|SERVICE STATION|BANK/.test(d)) return 'com'
  if (/SINGLE FAMILY|RESIDENT|RES |AGRIC|FARM|RURAL|DEVELOPER|ACREAGE|CONDO|TOWNHOUSE|MOBILE/.test(d)) return 'res'
  return d ? 'other' : null
}
const near = (c, where, outFields) => ({
  f: 'json', where, outFields, geometry: `${c[0]},${c[1]}`, geometryType: 'esriGeometryPoint', inSR: 4326,
  distance: RADIUS_MI, units: 'esriSRUnit_StatuteMile', spatialRel: 'esriSpatialRelIntersects',
  returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0003, resultRecordCount: 2000,
})
const since = () => { const d = new Date(); d.setFullYear(d.getFullYear() - YEARS_BACK); return d }
const iso = (d) => d.toISOString().slice(0, 10)

/* each county returns rows: { id, price, date (ms), book, page, acres, pt } */
const COUNTY = {
  Mecklenburg: async (c) => {
    const r = await getJSON('/gis/clt/PLN/AllParcelData/MapServer/0/query', near(c,
      `txt_vacantorimproved LIKE 'VAC%' AND saledate >= DATE '${iso(since())}' AND saleprice > 1000`,
      'parcelid,saleprice,saledate,deed_book,deed_page,legalacres,landuse_description'))
    return (r.features || []).map(({ attributes: a, geometry }) => ({ id: a.parcelid, price: +a.saleprice, date: a.saledate, book: a.deed_book, page: a.deed_page, acres: +a.legalacres, pt: centerOf(geometry), kind: kindOf(a.landuse_description) }))
  },
  Cabarrus: async (c) => {
    const s = since()
    const r = await getJSON('/gis/cabarrus/OpenData/Tax_Parcels/MapServer/1/query', near(c,
      `VacantOrImproved = 'V' AND SaleYear >= ${s.getFullYear()} AND SalePrice > 1000`,
      'PIN14,SalePrice,SaleYear,SaleMonth,DeedBook,DeedPage,CALCULATED_ACREAGE'))
    return (r.features || []).map(({ attributes: a, geometry }) => ({ id: a.PIN14, price: +a.SalePrice, date: new Date(a.SaleYear, Math.max(0, (a.SaleMonth || 1) - 1), 15).getTime(), book: a.DeedBook, page: a.DeedPage, acres: +a.CALCULATED_ACREAGE, pt: centerOf(geometry) }))
      .filter((x) => x.date >= s.getTime())
  },
  York: async (c) => {
    const r = await getJSON('/gis/yorksc/Parcels/FeatureServer/0/query', near(c,
      `ImprovedStatus = 'Vacant' AND DateSold >= DATE '${iso(since())}' AND SalePrice > 1000`,
      'ParcelID,SalePrice,DateSold,TransferBook,TransferPage,GISSizeAC,LandUseDesc'))
    return (r.features || []).map(({ attributes: a, geometry }) => ({ id: a.ParcelID, price: +a.SalePrice, date: a.DateSold, book: a.TransferBook, page: a.TransferPage, acres: +a.GISSizeAC, pt: centerOf(geometry), kind: kindOf(a.LandUseDesc) }))
  },
  Union: async (c) => {
    // Union keeps three sales per parcel; a land sale is one made before anything was built,
    // and deeds without stamps or between related parties aren't market sales
    const s = since(), y0 = s.getFullYear()
    const N = [1, 2, 3]
    const fields = ['PID', 'mapped_acres', 'YEARBLT', ...N.flatMap((n) => [`s${n}_SALESAMT`, `s${n}_SALEDATE`, `s${n}_DEED_BOOK`, `s${n}_DEED_PAGE`, `s${n}_DEEDQUAL_CODEDESC`])]
    const r = await getJSON('/gis/union/OperationalLayers/MapServer/215/query', near(c,
      `property_use IN ('RES','FARM') AND (s1_SALE_YEAR >= ${y0} OR s2_SALE_YEAR >= ${y0} OR s3_SALE_YEAR >= ${y0})`, fields.join(',')))
    const nonMarket = /NO STAMPS|FAMILY|AFFILIAT|NOT OPEN MARKET|GIFT|ESTATE/i
    const out = []
    for (const { attributes: a, geometry } of r.features || []) {
      for (const n of N) {
        const date = a[`s${n}_SALEDATE`], price = Number(a[`s${n}_SALESAMT`])
        if (!date || !(price > 1000) || date < s.getTime() || nonMarket.test(a[`s${n}_DEEDQUAL_CODEDESC`] || '')) continue
        if (Number(a.YEARBLT) > 0 && Number(a.YEARBLT) <= new Date(date).getFullYear()) continue
        out.push({ id: a.PID, price, date, book: a[`s${n}_DEED_BOOK`], page: a[`s${n}_DEED_PAGE`], acres: +a.mapped_acres, pt: centerOf(geometry), kind: 'res' })
      }
    }
    return out
  },
}

// a deed that also covered built parcels prices houses, not land: find those deeds
const BUILT = {
  Mecklenburg: { url: '/gis/clt/PLN/AllParcelData/MapServer/0/query', book: 'deed_book', page: 'deed_page', built: "txt_vacantorimproved NOT LIKE 'VAC%'" },
  Cabarrus: { url: '/gis/cabarrus/OpenData/Tax_Parcels/MapServer/1/query', book: 'DeedBook', page: 'DeedPage', built: "VacantOrImproved <> 'V'" },
  York: { url: '/gis/yorksc/Parcels/FeatureServer/0/query', book: 'TransferBook', page: 'TransferPage', built: "ImprovedStatus <> 'Vacant'" },
}
const q = (v) => `'${String(v).replace(/'/g, "''")}'`
async function deedsWithBuilt(county, sales) {
  const cfg = BUILT[county], out = new Set()
  const keyed = sales.filter((d) => d.book && d.page)
  if (!cfg || !keyed.length) return out
  const chunks = []
  for (let i = 0; i < keyed.length; i += 25) chunks.push(keyed.slice(i, i + 25))
  await Promise.all(chunks.map(async (ch) => {
    const pairs = ch.map((d) => `(${cfg.book} = ${q(d.book)} AND ${cfg.page} = ${q(d.page)})`).join(' OR ')
    const r = await getJSON(cfg.url, { f: 'json', where: `(${pairs}) AND ${cfg.built}`, outFields: `${cfg.book},${cfg.page}`, returnGeometry: false, resultRecordCount: 2000 })
    for (const { attributes: a } of r.features || []) out.add(`${a[cfg.book]}|${a[cfg.page]}`)
  }))
  return out
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null }

/** Nearby vacant-land sales for a parcel: { sales (nearest first), medianPerAc, count, radius, years }. */
export async function compsFor(parcel, county, selfId) {
  const fn = COUNTY[county]
  if (!fn) return null
  const c = turf.pointOnFeature(parcel).geometry.coordinates
  const rows = (await fn(c)).filter((r) => r.pt && r.acres > 0 && Number.isFinite(r.price) && r.date)
  // group parcels on one deed into one sale
  const deeds = new Map()
  for (const r of rows) {
    const k = r.book && r.page ? `${r.book}|${r.page}|${new Date(r.date).toISOString().slice(0, 10)}` : `${r.id}|${r.date}`
    const d = deeds.get(k)
    if (!d) deeds.set(k, { ...r, ids: [r.id] })
    else if (!d.ids.includes(r.id)) { d.acres += r.acres; d.ids.push(r.id); if (r.kind === 'com') d.kind = 'com' }
  }
  const mixed = await deedsWithBuilt(county, [...deeds.values()]).catch(() => new Set())
  const sales = [...deeds.values()]
    .filter((d) => d.acres >= MIN_ACRES && !d.ids.includes(selfId) && !mixed.has(`${d.book}|${d.page}`))
    .map((d) => ({ ...d, perAc: d.price / d.acres, miles: turf.distance(c, d.pt, { units: 'miles' }), parcels: d.ids.length }))
    .filter((d) => d.perAc >= 1000) // nominal transfers aren't market sales
    .sort((a, b) => a.miles - b.miles)
  const typed = county !== 'Cabarrus' // Cabarrus records no land use
  const res = sales.filter((s) => s.kind === 'res')
  return { sales, typed, count: sales.length, medianPerAc: median((typed ? res : sales).map((s) => s.perAc)), resCount: res.length, radius: RADIUS_MI, years: YEARS_BACK, center: c }
}
