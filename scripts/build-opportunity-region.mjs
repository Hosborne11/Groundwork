#!/usr/bin/env node
/**
 * Builds opportunity hexagons for the counties around Mecklenburg:
 *   public/data/opportunity-cabarrus.json, -york.json, -union.json, -iredell.json, -catawba.json, -lincoln.json
 *
 *   npm run data:opportunity-region            (every county)
 *   npm run data:opportunity-region cabarrus   (one county)
 *
 * Same hexagon grid and signals as the Mecklenburg build, using what each county publishes.
 * Each file lists which signals it has, and the app scores each county against itself.
 */
import fs from 'node:fs/promises'
import * as turf from '@turf/turf'

const CELL_MILES = 0.4
const NOW = new Date()
const FIRST_YEAR = 2020
const YEARS = Array.from({ length: NOW.getFullYear() - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i)
const yearIx = (ms) => { const y = new Date(ms).getFullYear(); return y >= FIRST_YEAR && y <= NOW.getFullYear() ? y - FIRST_YEAR : -1 }
const yearsAgo = (n) => new Date(NOW.getFullYear() - n, NOW.getMonth(), NOW.getDate())
const RECENT_FROM = yearsAgo(2), PRIOR_FROM = yearsAgo(6), PRIOR_TO = yearsAgo(4)
const MIN_SALES = 5, TREND_CAP = [-0.5, 1.5]
const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb'
const ROAD_LAYERS = [{ id: 2, w: 4 }, { id: 6, w: 5 }, { id: 8, w: 1 }] // primary, secondary, local roads

const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36' }
const qs = (o) => new URLSearchParams(o).toString()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const round = (g, d = 5) => JSON.parse(JSON.stringify(g, (k, v) => (typeof v === 'number' ? Math.round(v * 10 ** d) / 10 ** d : v)))
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const centerOf = (f) => { if (!f?.geometry) return null; try { return turf.pointOnFeature(f).geometry.coordinates } catch { return null } }
const acresOf = (f) => { if (!f?.geometry) return 0; try { return turf.area(f) / 4046.86 } catch { return 0 } }

async function get(url, params, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`${url}/query?${qs(params)}`, { headers: HEADERS })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const txt = await r.text()
      if (!txt) throw new Error('empty response from the server')
      const j = JSON.parse(txt)
      if (j.error) throw new Error(j.error.message)
      return j
    } catch (e) {
      if (i === tries - 1) throw new Error(`${url.split('/services/')[1] || url}: ${e.message}`)
      await sleep(1000 * (i + 1))
    }
  }
}
async function getAll(url, params, label, pageSize = 2000) {
  const out = []
  for (let offset = 0; ; offset += pageSize) {
    const j = await get(url, { ...params, resultOffset: offset, resultRecordCount: pageSize, f: 'geojson' })
    const feats = j.features || []
    out.push(...feats)
    process.stdout.write(`\r  ${label}: ${out.length}`)
    if (feats.length < pageSize && !j.exceededTransferLimit && !j.properties?.exceededTransferLimit) break
    await sleep(150)
  }
  process.stdout.write('\n')
  return out
}

/* ---------------- shared building blocks ---------------- */
async function makeGrid(geoid, prefix) {
  const fc = await get(`${TIGER}/State_County/MapServer/1`, { where: `GEOID='${geoid}'`, outFields: 'GEOID', returnGeometry: true, outSR: 4326, f: 'geojson' })
  const county = fc.features[0]
  const grid = turf.hexGrid(turf.bbox(county), CELL_MILES, { units: 'miles' })
  const hexes = grid.features.filter((h) => turf.booleanIntersects(h, county)).map((h, i) => ({
    id: `${prefix}${i}`, geom: h.geometry, c: turf.centroid(h).geometry.coordinates, bbox: turf.bbox(h),
    m: { rezApproved: 0, rezActive: 0, rezAcres: 0, sales: 0, saleAcres: 0, vacantAc: 0, bigVacantAc: 0, bigVacantN: 0, water: 0, sewer: 0, growthShare: 0, newHomes: 0 },
    ppa: { small: { recent: [], prior: [] }, tract: { recent: [], prior: [] } },
    t: { filed: YEARS.map(() => 0), approved: YEARS.map(() => 0), sales: YEARS.map(() => 0), built: YEARS.map(() => 0) },
    rezList: [], roads: {},
  }))
  const B = 0.01, buckets = new Map(), key = (x, y) => `${Math.floor(x / B)},${Math.floor(y / B)}`
  for (const h of hexes) for (let x = h.bbox[0]; x <= h.bbox[2] + B; x += B) for (let y = h.bbox[1]; y <= h.bbox[3] + B; y += B) {
    const k = key(x, y); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(h)
  }
  const hexAt = (pt) => { if (!pt) return null; for (const h of buckets.get(key(pt[0], pt[1])) || []) if (turf.booleanPointInPolygon(pt, h.geom)) return h; return null }
  console.log(`  ${hexes.length} hexagons`)
  return { county, hexes, hexAt }
}

function addVacant(features, hexAt, acresField) {
  for (const f of features) {
    const ac = Number(f.properties[acresField]) || acresOf(f)
    const h = hexAt(centerOf(f))
    if (!h || !(ac > 0)) continue
    h.m.vacantAc += ac
    if (ac >= 2) { h.m.bigVacantAc += ac; h.m.bigVacantN++ }
  }
}

/** sales: [{ id, price, date (ms), book, page, acres, pt }] */
function addSales(sales, hexAt) {
  const deeds = new Map()
  for (const s of sales) {
    if (!s.pt) continue
    const k = s.book ? `${s.book}|${s.page}|${s.date}` : `${s.id}|${s.date}` // parcels on one deed are one sale
    const d = deeds.get(k) || { price: s.price, date: s.date, acres: 0, pt: s.pt }
    d.acres += s.acres
    deeds.set(k, d)
  }
  for (const d of deeds.values()) {
    const h = hexAt(d.pt)
    if (!h) continue
    if (d.date >= RECENT_FROM.getTime()) { h.m.sales++; h.m.saleAcres += d.acres }
    const sy = yearIx(d.date); if (sy >= 0) h.t.sales[sy]++
    const ppa = d.acres >= 0.1 ? d.price / d.acres : null
    if (!ppa || ppa > 20e6) continue
    const band = d.acres < 1 ? h.ppa.small : h.ppa.tract
    if (d.date >= RECENT_FROM.getTime()) band.recent.push(ppa)
    else if (d.date >= PRIOR_FROM.getTime() && d.date < PRIOR_TO.getTime()) band.prior.push(ppa)
  }
  return deeds.size
}

function addMains(features, hexAt, kind) {
  for (const f of features) {
    if (!f.geometry) continue
    const hit = new Set()
    for (const ln of turf.flatten(f).features) {
      const L = turf.length(ln, { units: 'feet' })
      for (let d = 0; d <= L; d += 400) { const h = hexAt(turf.along(ln, d, { units: 'feet' }).geometry.coordinates); if (h) hit.add(h) }
    }
    for (const h of hit) h.m[kind]++
  }
}

async function addRoadNames(county, hexes, hexAt) {
  const bbox = turf.bbox(county).join(',')
  for (const { id, w } of ROAD_LAYERS) {
    const roads = await getAll(`${TIGER}/Transportation/MapServer/${id}`, { geometry: bbox, geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'NAME', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, geometryPrecision: 5 }, `roads (layer ${id})`)
    for (const f of roads) {
      const name = (f.properties.NAME || '').trim()
      if (!name || !f.geometry) continue
      for (const ln of turf.flatten(f).features) {
        const L = turf.length(ln, { units: 'feet' })
        for (let d = 100; d < L; d += 200) { const h = hexAt(turf.along(ln, d, { units: 'feet' }).geometry.coordinates); if (h) h.roads[name] = (h.roads[name] || 0) + 200 * w }
      }
    }
  }
  for (const h of hexes) {
    const [first, second] = Object.entries(h.roads).sort((a, b) => b[1] - a[1])
    h.name = first ? (second && second[1] >= 0.3 * first[1] ? `${first[0]} & ${second[0]}` : first[0]) : null
  }
}

function finishTrends(hexes) {
  const spacing = CELL_MILES * Math.sqrt(3) * 1.15
  for (const h of hexes) {
    const ring = hexes.filter((o) => turf.distance(h.c, o.c, { units: 'miles' }) <= spacing)
    const bands = []
    for (const key of ['small', 'tract']) {
      const recent = ring.flatMap((o) => o.ppa[key].recent), prior = ring.flatMap((o) => o.ppa[key].prior)
      if (recent.length < MIN_SALES || prior.length < MIN_SALES) continue
      const r = median(recent), p = median(prior)
      bands.push({ band: key, recent: r, prior: p, nR: recent.length, nP: prior.length, trend: r / p - 1, w: Math.min(recent.length, prior.length) })
    }
    const wsum = bands.reduce((t, b) => t + b.w, 0)
    const raw = wsum ? bands.reduce((t, b) => t + b.trend * b.w, 0) / wsum : null
    h.m.priceTrend = raw == null ? null : Math.max(TREND_CAP[0], Math.min(TREND_CAP[1], raw))
    h.m.trendBands = bands.map(({ w, ...b }) => b)
  }
}

async function write(file, meta, hexes) {
  const out = {
    generated: NOW.toISOString(), cellMiles: CELL_MILES, years: YEARS, partialYear: { year: NOW.getFullYear(), through: NOW.toISOString().slice(0, 10) },
    ...meta,
    hexes: hexes.map((h) => ({ id: h.id, name: h.name, g: round(h.geom).coordinates[0], m: round(h.m, 3), t: h.t, place: null, rz: h.rezList.slice(0, 8) })),
  }
  await fs.mkdir('public/data', { recursive: true })
  await fs.writeFile(file, JSON.stringify(out))
  const kb = Math.round((await fs.stat(file)).size / 1024)
  const active = hexes.filter((h) => h.m.rezApproved + h.m.sales + h.m.bigVacantN > 0).length
  console.log(`Wrote ${file} (${kb} KB): ${hexes.length} hexagons, ${active} with activity\n`)
}

/* ---------------- Cabarrus County, NC ---------------- */
async function cabarrus() {
  console.log('CABARRUS COUNTY')
  const PARCELS = 'https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Tax_Parcels/MapServer/1'
  const CASES = 'https://services2.arcgis.com/0esqB0FgvL32hAbY/arcgis/rest/services/Case_Polygons/FeatureServer/7'
  const SEWER = 'https://services2.arcgis.com/0esqB0FgvL32hAbY/arcgis/rest/services/SGravityMain/FeatureServer/0'
  const WATER = 'https://services2.arcgis.com/0esqB0FgvL32hAbY/arcgis/rest/services/WaterSystem/FeatureServer/7'
  const { county, hexes, hexAt } = await makeGrid('37025', 'c')

  // Concord's rezoning cases (the only Cabarrus rezonings published with dates; the list stops in 2024)
  const cases = await getAll(CASES, { where: "CaseType = 'Zoning Map Amendment'", outFields: 'CaseNumber,Status,MostRecentUpdate,Year,Description', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, geometryPrecision: 5 }, 'Concord rezoning cases')
  for (const f of cases) {
    const p = f.properties, h = hexAt(centerOf(f))
    if (!h) continue
    const upd = (p.MostRecentUpdate || '').match(/^(\d{4}-\d{2}-\d{2})/)?.[1]
    const when = upd ? Date.parse(upd) : p.Year ? Date.UTC(p.Year, 6, 1) : null
    const fy = p.Year ? p.Year - FIRST_YEAR : -1; if (fy >= 0 && fy < YEARS.length) h.t.filed[fy]++
    const approved = /approv/i.test(p.MostRecentUpdate || '') && !/withdrawn|denied/i.test(p.Status || '')
    if (approved && when) {
      const ay = yearIx(when); if (ay >= 0) h.t.approved[ay]++
      if (when >= yearsAgo(3).getTime()) { h.m.rezApproved++; h.m.rezAcres += acresOf(f) }
      h.rezList.push([p.CaseNumber, (p.Description || '').replace(/^.*?to\s+/i, '').slice(0, 40), 'Approved'])
    }
  }

  // vacant land, and vacant-land sales (the county keeps each parcel's most recent sale)
  const vacant = await getAll(PARCELS, { where: "VacantOrImproved = 'V'", outFields: 'PIN14,CALCULATED_ACREAGE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, geometryPrecision: 5 }, 'vacant parcels')
  addVacant(vacant, hexAt, 'CALCULATED_ACREAGE')
  const sold = await getAll(PARCELS, { where: `VacantOrImproved = 'V' AND SaleYear >= ${FIRST_YEAR} AND SalePrice > 1000`, outFields: 'PIN14,SalePrice,SaleYear,SaleMonth,DeedBook,DeedPage,CALCULATED_ACREAGE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, geometryPrecision: 5 }, 'vacant-land sales')
  const deeds = addSales(sold.filter((f) => f.geometry).map((f) => {
    const p = f.properties
    return { id: p.PIN14, price: Number(p.SalePrice), date: Date.UTC(p.SaleYear, Math.max(0, (p.SaleMonth || 7) - 1), 15), book: p.DeedBook, page: p.DeedPage, acres: Number(p.CALCULATED_ACREAGE) || acresOf(f), pt: centerOf(f) }
  }), hexAt)

  // Concord's sewer and water mains (actual pipes; other utilities in the county don't publish theirs)
  // (the two layers name their ID field differently; asking for a field that doesn't exist returns nothing)
  for (const [url, idField, kind, label] of [[SEWER, 'OBJECTID', 'sewer', 'Concord sewer mains'], [WATER, 'FID', 'water', 'Concord water mains']]) {
    try {
      addMains(await getAll(url, { where: '1=1', outFields: idField, returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, geometryPrecision: 5 }, label), hexAt, kind)
    } catch (e) {
      console.log(`\n  Skipped ${label}: ${e.message || 'no response'}. The rest of the build continues without it.`)
    }
  }

  await addRoadNames(county, hexes, hexAt)
  finishTrends(hexes)
  await write('public/data/opportunity-cabarrus.json', {
    county: 'Cabarrus',
    factors: ['rezoning', 'sales', 'trend', 'land', 'utilities'],
    measures: ['filed', 'approved', 'sales'],
    notes: {
      rezoning: 'City of Concord rezoning cases only; Concord stopped updating this list after 2024.',
      utilities: 'City of Concord water and sewer mains only.',
      sales: 'Cabarrus keeps only each parcel’s most recent sale, so earlier years are undercounted.',
    },
  }, hexes)
  console.log(`  ${cases.length} rezoning cases, ${vacant.length} vacant parcels, ${deeds} land sales (by deed)`)
}

/* ---------------- York County, SC ---------------- */
async function york() {
  console.log('YORK COUNTY')
  const Y = 'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services'
  const PARCELS = `${Y}/Parcels/FeatureServer/0`
  const ZONING = `${Y}/${encodeURIComponent('York County Zoning (regions)')}/FeatureServer/0`
  const SERVICE = `${Y}/${encodeURIComponent('County Water and Sewer Service Area Boundary')}/FeatureServer/0`
  const { county, hexes, hexAt } = await makeGrid('45091', 'y')

  // approved rezonings recorded on the county zoning map (unincorporated York County)
  const zones = await getAll(ZONING, { where: `RezoningCaseNumber IS NOT NULL AND CouncilAdoptionDate >= DATE '${FIRST_YEAR - 1}-01-01'`, outFields: 'RezoningCaseNumber,CouncilAdoptionDate,zone', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, geometryPrecision: 5 }, 'rezoned areas')
  const byCase = new Map()
  for (const f of zones) {
    const p = f.properties
    const c = byCase.get(p.RezoningCaseNumber) || { date: p.CouncilAdoptionDate, zone: p.zone, acres: 0, f }
    c.acres += acresOf(f)
    byCase.set(p.RezoningCaseNumber, c)
  }
  for (const [num, c] of byCase) {
    const h = hexAt(centerOf(c.f))
    if (!h) continue
    const ay = yearIx(c.date); if (ay >= 0) h.t.approved[ay]++
    if (c.date >= yearsAgo(3).getTime()) { h.m.rezApproved++; h.m.rezAcres += c.acres }
    h.rezList.push([`York ${num}`, c.zone, 'Approved'])
  }

  const vacant = await getAll(PARCELS, { where: "ImprovedStatus = 'Vacant'", outFields: 'ParcelID,GISSizeAC', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, geometryPrecision: 5 }, 'vacant parcels')
  addVacant(vacant, hexAt, 'GISSizeAC')
  const sold = await getAll(PARCELS, { where: `ImprovedStatus = 'Vacant' AND DateSold >= DATE '${FIRST_YEAR}-01-01' AND SalePrice > 1000`, outFields: 'ParcelID,SalePrice,DateSold,TransferBook,TransferPage,GISSizeAC', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, geometryPrecision: 5 }, 'vacant-land sales')
  const deeds = addSales(sold.filter((f) => f.geometry).map((f) => {
    const p = f.properties
    return { id: p.ParcelID, price: Number(p.SalePrice), date: p.DateSold, book: p.TransferBook, page: p.TransferPage, acres: Number(p.GISSizeAC) || acresOf(f), pt: centerOf(f) }
  }), hexAt)

  // water and sewer service areas (York publishes provider boundaries, not pipes)
  const areas = await getAll(SERVICE, { where: '1=1', outFields: 'SVCPROVIDER', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, geometryPrecision: 5 }, 'service areas')
  for (const h of hexes) if (areas.some((a) => a.geometry && turf.booleanPointInPolygon(h.c, a))) { h.m.water = 1; h.m.sewer = 1 }

  await addRoadNames(county, hexes, hexAt)
  finishTrends(hexes)
  await write('public/data/opportunity-york.json', {
    county: 'York',
    factors: ['rezoning', 'sales', 'trend', 'land', 'utilities'],
    measures: ['approved', 'sales'],
    notes: {
      rezoning: 'Rezonings approved by York County (unincorporated areas); town rezonings and pending cases aren’t published.',
      utilities: 'Inside a public water and sewer provider’s service area (York publishes service areas, not pipes).',
      sales: 'York keeps only each parcel’s most recent sale, so earlier years are undercounted.',
    },
  }, hexes)
  console.log(`  ${byCase.size} rezoning cases, ${vacant.length} vacant parcels, ${deeds} land sales (by deed)`)
}

/* ---------------- Union County, NC ---------------- */
async function union() {
  console.log('UNION COUNTY')
  const PARCELS = 'https://gis.unioncountync.gov/server/rest/services/OperationalLayers/MapServer/215'
  const { county, hexes, hexAt } = await makeGrid('37179', 'u')
  const geo = { returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, geometryPrecision: 5 }
  const HOMES_FARMS = ['RES', 'FARM']
  const use = (f) => (f.properties.property_use || '').trim().toUpperCase()

  // Vacant land: Union records buildings only for homes and farms, so "no building on record"
  // means vacant only for those. (The server rejects this as one query, so filter here.)
  const noBuilding = await getAll(PARCELS, { where: "(YEARBLT IS NULL OR YEARBLT = 0) AND (STRUCTTYPE IS NULL OR STRUCTTYPE = '')", outFields: 'PID,mapped_acres,property_use', ...geo }, 'parcels with no building on record')
  const vacant = noBuilding.filter((f) => HOMES_FARMS.includes(use(f)))
  addVacant(vacant, hexAt, 'mapped_acres')

  // Land sales: Union keeps three sales per parcel. A sale counts as a land sale when nothing was
  // built yet (no year built, or built after the sale year); deeds without stamps or between
  // family or affiliated parties aren't market sales.
  const S = [1, 2, 3]
  const saleFields = S.flatMap((n) => [`s${n}_SALESAMT`, `s${n}_SALEDATE`, `s${n}_DEED_BOOK`, `s${n}_DEED_PAGE`, `s${n}_DEEDQUAL_CODEDESC`])
  const sold = await getAll(PARCELS, {
    where: `property_use IN ('RES','FARM') AND (s1_SALE_YEAR >= ${FIRST_YEAR} OR s2_SALE_YEAR >= ${FIRST_YEAR} OR s3_SALE_YEAR >= ${FIRST_YEAR})`,
    outFields: ['PID', 'mapped_acres', 'YEARBLT', ...saleFields].join(','), ...geo,
  }, 'parcels sold since 2020')
  const nonMarket = /NO STAMPS|FAMILY|AFFILIAT|NOT OPEN MARKET|GIFT|ESTATE/i
  const landSales = []
  for (const f of sold) {
    if (!f.geometry) continue
    const p = f.properties, pt = centerOf(f), acres = Number(p.mapped_acres) || acresOf(f)
    for (const n of S) {
      const date = p[`s${n}_SALEDATE`], price = Number(p[`s${n}_SALESAMT`])
      if (!date || !(price >= 1000) || nonMarket.test(p[`s${n}_DEEDQUAL_CODEDESC`] || '')) continue
      const y = new Date(date).getFullYear()
      if (y < FIRST_YEAR || (Number(p.YEARBLT) > 0 && Number(p.YEARBLT) <= y)) continue // already built when sold
      landSales.push({ id: p.PID, price, date, book: p[`s${n}_DEED_BOOK`], page: p[`s${n}_DEED_PAGE`], acres, pt })
    }
  }
  const deeds = addSales(landSales, hexAt)

  // New homes by year built (the county records a year's new homes after that year ends)
  const homes = await getAll(PARCELS, { where: `YEARBLT >= ${FIRST_YEAR}`, outFields: 'PID,YEARBLT', ...geo }, 'homes built since 2020')
  for (const f of homes) {
    const h = hexAt(centerOf(f))
    if (!h) continue
    const y = Number(f.properties.YEARBLT)
    const iy = y - FIRST_YEAR; if (iy >= 0 && iy < YEARS.length) h.t.built[iy]++
    if (y >= NOW.getFullYear() - 2) h.m.newHomes++
  }

  await addRoadNames(county, hexes, hexAt)
  finishTrends(hexes)
  await write('public/data/opportunity-union.json', {
    county: 'Union',
    factors: ['sales', 'trend', 'land', 'building'],
    measures: ['sales', 'built'],
    notes: {
      sales: 'Includes lots sold before a house was built on them, from Union’s three most recent sales per parcel.',
      building: 'Homes by year built; the county records each year’s new homes after the year ends.',
      land: 'Homes and farmland with no building on record (Union doesn’t record commercial buildings).',
    },
  }, hexes)
  console.log(`  ${vacant.length} vacant home and farm parcels, ${deeds} land sales (by deed), ${homes.length} homes built since ${FIRST_YEAR}`)
}

/* ---------------- Iredell, Catawba, and Lincoln counties, NC ---------------- */
// Shared shape: vacant land, vacant-land sales, and (where recorded) new homes by year built.
const mdy = (s) => {
  const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/)
  if (!m) return null
  let y = +m[3]
  if (m[3].length === 2) y += y > NOW.getFullYear() % 100 ? 1900 : 2000
  return Date.UTC(y, +m[1] - 1, +m[2])
}
const saleYears = (field, twoDigit) => YEARS.map((y) => `${field} LIKE '%${twoDigit ? `/${String(y).slice(2)}` : y}'`).join(' OR ')

async function simpleCounty({ name, geoid, prefix, file, url, pageSize, vacantWhere, acresField, idField, salesWhere, saleFields, toSale, builtWhere, builtYear, notes }) {
  console.log(`${name.toUpperCase()} COUNTY`)
  const { county, hexes, hexAt } = await makeGrid(geoid, prefix)
  const geo = { returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0002, geometryPrecision: 5 }
  const vacant = await getAll(url, { where: vacantWhere, outFields: `${idField},${acresField}`, ...geo }, 'vacant parcels', pageSize)
  addVacant(vacant, hexAt, acresField)
  const sold = await getAll(url, { where: salesWhere, outFields: saleFields, ...geo }, 'vacant-land sales', pageSize)
  const deeds = addSales(sold.filter((f) => f.geometry).map((f) => toSale(f.properties, f)).filter((x) => x && x.date && x.price > 1000), hexAt)
  let homes = []
  if (builtWhere) {
    homes = await getAll(url, { where: builtWhere, outFields: `${idField},${builtYear}`, ...geo }, 'homes built since 2020', pageSize)
    for (const f of homes) {
      const h = hexAt(centerOf(f))
      if (!h) continue
      const y = Number(f.properties[builtYear])
      const iy = y - FIRST_YEAR; if (iy >= 0 && iy < YEARS.length) h.t.built[iy]++
      if (y >= NOW.getFullYear() - 2) h.m.newHomes++
    }
  }
  await addRoadNames(county, hexes, hexAt)
  finishTrends(hexes)
  await write(file, {
    county: name,
    factors: ['sales', 'trend', 'land', ...(builtWhere ? ['building'] : [])],
    measures: ['sales', ...(builtWhere ? ['built'] : [])],
    notes,
  }, hexes)
  console.log(`  ${vacant.length} vacant parcels, ${deeds} land sales (by deed)${builtWhere ? `, ${homes.length} homes built since ${FIRST_YEAR}` : ''}`)
}

// Iredell: the sale fields hold the last sale and say whether it included a building; the deed
// fields hold the latest deed, which is the sale's deed only when the dates match.
const iredell = () => simpleCounty({
  name: 'Iredell', geoid: '37097', prefix: 'i', file: 'public/data/opportunity-iredell.json', pageSize: 2000,
  url: 'https://maps.iredellcountync.gov/server/rest/services/Data/TaxSQL_Parcels/FeatureServer/0',
  vacantWhere: 'Bldg_Value = 0', acresField: 'TaxAcres', idField: 'PIN',
  salesWhere: `Sale_Is_Improved = 'V' AND Sale_Yr >= ${FIRST_YEAR} AND Sales_Price > 1000`,
  saleFields: 'PIN,Sales_Price,Sale_Date,DWBook,DWPage,DeedDate,TaxAcres',
  toSale: (p, f) => {
    const date = mdy(p.Sale_Date); if (!date) return null
    const d = new Date(date), deedIsSale = String(p.DeedDate || '').slice(0, 6) === `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    return { id: p.PIN, price: Number(p.Sales_Price), date, book: deedIsSale ? p.DWBook : `sale ${p.Sale_Date}`, page: deedIsSale ? p.DWPage : String(p.Sales_Price), acres: Number(p.TaxAcres) || acresOf(f), pt: centerOf(f) }
  },
  builtWhere: `AYB >= ${FIRST_YEAR}`, builtYear: 'AYB',
  notes: {
    sales: 'Iredell keeps only each parcel’s most recent sale, so earlier years are undercounted.',
    building: 'Buildings by year built.',
  },
})

// Catawba: money and dates are stored as text ("$45,000", "03/14/25"), so years are matched by pattern.
const catawba = () => simpleCounty({
  name: 'Catawba', geoid: '37035', prefix: 'w', file: 'public/data/opportunity-catawba.json', pageSize: 1000,
  url: 'https://arcgis2.catawbacountync.gov/arcgis/rest/services/energov/ugly_map/MapServer/0',
  vacantWhere: "Total_Buildings_Value IN ('0', '$0')", acresField: 'Caculated_Acreage', idField: 'PIN',
  salesWhere: `Total_Buildings_Value IN ('0', '$0') AND (${saleYears('Sale_Date', true)})`,
  saleFields: 'PIN,Sale_Amount,Sale_Date,Deed_Book,Deed_Page,Deed_Date,Caculated_Acreage',
  toSale: (p, f) => {
    const date = mdy(p.Sale_Date); if (!date) return null
    const dd = mdy(p.Deed_Date), d = new Date(date), e = dd && new Date(dd)
    const deedIsSale = !!(e && e.getUTCFullYear() === d.getUTCFullYear() && e.getUTCMonth() === d.getUTCMonth())
    const price = Number(String(p.Sale_Amount || '').replace(/[$,]/g, ''))
    return { id: p.PIN, price, date, book: deedIsSale ? p.Deed_Book : `sale ${p.Sale_Date}`, page: deedIsSale ? p.Deed_Page : String(price), acres: Number(p.Caculated_Acreage) || acresOf(f), pt: centerOf(f) }
  },
  builtWhere: `Year_Built >= '${FIRST_YEAR}' AND Year_Built < '2100'`, builtYear: 'Year_Built',
  notes: {
    sales: 'Parcels that are vacant now and sold since 2020; Catawba keeps only each parcel’s most recent sale.',
    building: 'Buildings by year built.',
  },
})

// Lincoln: the parcel layer flags vacant land; it doesn't publish year built.
const lincoln = () => simpleCounty({
  name: 'Lincoln', geoid: '37109', prefix: 'l', file: 'public/data/opportunity-lincoln.json', pageSize: 2500,
  url: 'https://arcgisserver.lincolncountync.gov/arcgis/rest/services/Server_OperationalSP/MapServer/6',
  vacantWhere: "VACANT = 'YES'", acresField: 'ACRE', idField: 'PIN',
  salesWhere: `VACANT = 'YES' AND SALEPRICE > 1000 AND (${saleYears('SDATE', false)})`,
  saleFields: 'PIN,SALEPRICE,SDATE,DEEDBK,DEEDPG,DEEDYR,ACRE',
  toSale: (p, f) => {
    const date = mdy(p.SDATE); if (!date) return null
    const deedIsSale = Number(p.DEEDYR) === new Date(date).getUTCFullYear()
    return { id: p.PIN, price: Number(p.SALEPRICE), date, book: deedIsSale ? p.DEEDBK : `sale ${p.SDATE}`, page: deedIsSale ? p.DEEDPG : String(p.SALEPRICE), acres: Number(p.ACRE) || acresOf(f), pt: centerOf(f) }
  },
  notes: {
    sales: 'Parcels that are vacant now and sold since 2020; Lincoln keeps only each parcel’s most recent sale.',
  },
})

const which = (process.argv[2] || 'all').toLowerCase()
if (which === 'all' || which === 'cabarrus') await cabarrus()
if (which === 'all' || which === 'york') await york()
if (which === 'all' || which === 'union') await union()
// each of these runs on its own, so one county's server being down doesn't stop the others
for (const [name, run] of [['iredell', iredell], ['catawba', catawba], ['lincoln', lincoln]]) {
  if (which !== 'all' && which !== name) continue
  try { await run() } catch (e) { console.log(`\n  ${name} skipped: ${e.message}`); process.exitCode = 1 }
}
