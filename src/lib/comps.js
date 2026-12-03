// Comparable land sales: vacant-land sales near a parcel, from each county's parcel records.
// Parcels sold together on one deed are one sale (the counties repeat the full price on each).
import * as turf from '@turf/turf'
import { getJSON } from './gis'
import { mdy } from './parcels'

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
  // Iredell: the sale fields hold the last sale; the deed fields hold the latest deed, which matches
  // the sale only when the dates agree. Otherwise parcels sold together share a price and date.
  Iredell: async (c) => {
    const s = since()
    const r = await getJSON('/gis/iredell/Data/TaxSQL_Parcels/FeatureServer/0/query', near(c,
      `Sale_Is_Improved = 'V' AND Sale_Yr >= ${s.getFullYear()} AND Sales_Price > 1000`,
      'PIN,Sales_Price,Sale_Date,DWBook,DWPage,DeedDate,TaxAcres,Land_Use_Code'))
    return (r.features || []).map(({ attributes: a, geometry }) => {
      const m = String(a.Sale_Date || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
      if (!m) return null
      const date = new Date(+m[3], +m[1] - 1, +m[2]).getTime()
      const deedIsSale = String(a.DeedDate || '').slice(0, 6) === `${m[3]}${m[1].padStart(2, '0')}`
      const lu = String(a.Land_Use_Code || '')
      return {
        id: String(a.PIN).replace(/\.000$/, ''), price: +a.Sales_Price, date, acres: +a.TaxAcres, pt: centerOf(geometry),
        book: deedIsSale ? a.DWBook : `sale ${a.Sale_Date}`, page: deedIsSale ? a.DWPage : String(a.Sales_Price),
        // land use codes: 01xx–02xx homes and farms, 03xx–08xx multifamily, commercial, industrial
        kind: /^0[12]/.test(lu) ? 'res' : /^0[3-8]/.test(lu) ? 'com' : lu ? 'other' : null,
      }
    }).filter((x) => x && x.date >= s.getTime())
  },
  // Catawba: money and dates are text ("$45,000", "03/14/25"), so filter years by pattern and parse here.
  // Land type comes from the parcel's zoning.
  Catawba: async (c) => {
    const s = since(), years = []
    for (let y = s.getFullYear(); y <= new Date().getFullYear(); y++) years.push(`Sale_Date LIKE '%/${String(y).slice(2)}'`)
    const r = await getJSON('/gis/catawba/energov/ugly_map/MapServer/0/query', { ...near(c,
      `Total_Buildings_Value IN ('0', '$0') AND (${years.join(' OR ')})`,
      'PIN,Sale_Amount,Sale_Date,Deed_Book,Deed_Page,Deed_Date,Caculated_Acreage,Zoning'), resultRecordCount: 1000 })
    return (r.features || []).map(({ attributes: a, geometry }) => {
      const d = mdy(a.Sale_Date)
      if (!d) return null
      const dd = mdy(a.Deed_Date)
      const deedIsSale = !!(dd && dd.y === d.y && dd.mo === d.mo)
      const z = String(a.Zoning || '').toUpperCase()
      return {
        id: a.PIN, price: Number(String(a.Sale_Amount || '').replace(/[$,]/g, '')), date: new Date(d.y, d.mo - 1, d.d).getTime(), acres: +a.Caculated_Acreage, pt: centerOf(geometry),
        book: deedIsSale ? a.Deed_Book : `sale ${a.Sale_Date}`, page: deedIsSale ? a.Deed_Page : String(a.Sale_Amount),
        kind: /^(R-?\d|RCON|R-?[A-Z]?\d|NR|R$)/.test(z) ? 'res' : /^(B|C-|C\d|HC|RC|GI|LI|M-|EM|IND|O-?I|COI|CC|NC|321|PD-(IP|SC|O|C))/.test(z) ? 'com' : z ? 'other' : null,
      }
    }).filter((x) => x && x.date >= s.getTime())
  },
  // Lincoln: the deed fields hold the latest deed; it's the sale's deed when the years match.
  Lincoln: async (c) => {
    const s = since(), years = []
    for (let y = s.getFullYear(); y <= new Date().getFullYear(); y++) years.push(`SDATE LIKE '%${y}'`)
    const r = await getJSON('/gis/lincoln/Server_OperationalSP/MapServer/6/query', near(c,
      `VACANT = 'YES' AND SALEPRICE > 1000 AND (${years.join(' OR ')})`,
      'PIN,SALEPRICE,SDATE,DEEDBK,DEEDPG,DEEDYR,ACRE,AKRDC6'))
    return (r.features || []).map(({ attributes: a, geometry }) => {
      const d = mdy(a.SDATE)
      if (!d) return null
      const deedIsSale = Number(a.DEEDYR) === d.y
      const lc = String(a.AKRDC6 || '').toUpperCase()
      return {
        id: a.PIN, price: +a.SALEPRICE, date: new Date(d.y, d.mo - 1, d.d).getTime(), acres: +a.ACRE, pt: centerOf(geometry),
        book: deedIsSale ? a.DEEDBK : `sale ${a.SDATE}`, page: deedIsSale ? a.DEEDPG : String(a.SALEPRICE),
        kind: lc === 'RESIDENTIAL' ? 'res' : /COMMERCIAL|INDUSTRIAL/.test(lc) ? 'com' : lc ? 'other' : null,
      }
    }).filter((x) => x && x.date >= s.getTime())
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
  // Iredell records whether each sale included a building; sales without a matching deed are keyed by date and price
  Iredell: {
    url: '/gis/iredell/Data/TaxSQL_Parcels/FeatureServer/0/query', book: 'DWBook', page: 'DWPage', built: "Sale_Is_Improved = 'I'",
    match: (d) => (String(d.book).startsWith('sale ') ? `(Sale_Date = ${q(d.book.slice(5))} AND Sales_Price = ${Number(d.page)})` : null),
    fields: 'DWBook,DWPage,Sale_Date,Sales_Price', keys: (a) => [`${a.DWBook}|${a.DWPage}`, `sale ${a.Sale_Date}|${a.Sales_Price}`],
  },
  Catawba: {
    url: '/gis/catawba/energov/ugly_map/MapServer/0/query', book: 'Deed_Book', page: 'Deed_Page', built: "Total_Buildings_Value NOT IN ('0', '$0')",
    match: (d) => (String(d.book).startsWith('sale ') ? `(Sale_Date = ${q(d.book.slice(5))} AND Sale_Amount = ${q(d.page)})` : null),
    fields: 'Deed_Book,Deed_Page,Sale_Date,Sale_Amount', keys: (a) => [`${a.Deed_Book}|${a.Deed_Page}`, `sale ${a.Sale_Date}|${a.Sale_Amount}`],
  },
  Lincoln: {
    url: '/gis/lincoln/Server_OperationalSP/MapServer/6/query', book: 'DEEDBK', page: 'DEEDPG', built: "VACANT = 'NO'",
    match: (d) => (String(d.book).startsWith('sale ') ? `(SDATE = ${q(d.book.slice(5))} AND SALEPRICE = ${Number(d.page)})` : null),
    fields: 'DEEDBK,DEEDPG,SDATE,SALEPRICE', keys: (a) => [`${a.DEEDBK}|${a.DEEDPG}`, `sale ${a.SDATE}|${a.SALEPRICE}`],
  },
}
const q = (v) => `'${String(v).replace(/'/g, "''")}'`
async function deedsWithBuilt(county, sales) {
  const cfg = BUILT[county], out = new Set()
  const keyed = sales.filter((d) => d.book && d.page)
  if (!cfg || !keyed.length) return out
  const chunks = []
  for (let i = 0; i < keyed.length; i += 25) chunks.push(keyed.slice(i, i + 25))
  await Promise.all(chunks.map(async (ch) => {
    const pairs = ch.map((d) => cfg.match?.(d) || `(${cfg.book} = ${q(d.book)} AND ${cfg.page} = ${q(d.page)})`).join(' OR ')
    const r = await getJSON(cfg.url, { f: 'json', where: `(${pairs}) AND ${cfg.built}`, outFields: cfg.fields || `${cfg.book},${cfg.page}`, returnGeometry: false, resultRecordCount: 2000 })
    for (const { attributes: a } of r.features || []) for (const k of cfg.keys ? cfg.keys(a) : [`${a[cfg.book]}|${a[cfg.page]}`]) out.add(k)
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
