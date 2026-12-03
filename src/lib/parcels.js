import * as turf from '@turf/turf'
import { getJSON } from './gis'

// Mecklenburg (City of Charlotte GIS) and Cabarrus parcel sources.
const MECK = '/gis/clt/PLN/AllParcelData/MapServer/0'
const MECK_LINES = '/gis/clt/CountyData/Parcels/MapServer/0'
const CAB = '/gis/cabarrus/OpenData/Tax_Parcels/MapServer/1'
const YORK = '/gis/yorksc/Parcels/FeatureServer/0'
// Union County, NC: full tax parcel records (owner, values, last three sales)
const UNION = '/gis/union/OperationalLayers/MapServer/215'
const UNION_FIELDS = [
  'PID', 'ACCTNO', 'CURR_NAME1', 'CURR_NAME2', 'CURR_ADDR1', 'CURR_ADDR2', 'CURR_CITY', 'CURR_STATE', 'CURR_ZIPCODE',
  'PHYSSTRADD', 'LEGDESC_1', 'FMV_LAND', 'FMV_IMPRV', 'FMV_TOTAL', 'mapped_acres', 'gross_acres', 'YEARBLT', 'STRUCTTYPE',
  'property_use', 'subdivision', 'NBHDNAME', 'DIST_TWN',
  's1_SALESAMT', 's1_SALEDATE', 's1_DEED_BOOK', 's1_DEED_PAGE', 's1_DEEDQUAL_CODEDESC',
  's2_SALESAMT', 's2_SALEDATE', 's3_SALESAMT', 's3_SALEDATE',
].join(',')
// Iredell County, NC tax parcels (owner, values, last qualified sale, latest deed)
const IREDELL = '/gis/iredell/Data/TaxSQL_Parcels/FeatureServer/0'
const IREDELL_FIELDS = [
  'PIN', 'Name', 'ADD1', 'ADD2', 'ADD3', 'CITY', 'STATE', 'ZIP', 'HouseNumber', 'SDIR', 'STREET', 'STYPE', 'ST_SUFFIX',
  'DWBook', 'DWPage', 'DeedDate', 'TaxAcres', 'Lot', 'Pb_Pg', 'SD_Name', 'SD_Phase', 'Description',
  'Bldg_Value', 'Land_Value', 'Total_Value', 'Sale_Date', 'Sales_Price', 'Land_Use_Code', 'AYB',
  'CityLocationDescription',
].join(',')
// Catawba County, NC: the county's permit-map parcel layer carries owner, values, sale, and zoning
const CATAWBA = '/gis/catawba/energov/ugly_map/MapServer/0'
const CATAWBA_FIELDS = [
  'PIN', 'Name', 'Name2', 'Address', 'Address2', 'City', 'State', 'Zip', 'Caculated_Acreage', 'Subdivision', 'Subdivision_Lots',
  'Plat_Book', 'Plat_Page', 'Building_Number', 'Street_Name', 'Unit', 'Deed_Book', 'Deed_Page', 'Deed_Date', 'Tax_District',
  'Total_Buildings_Value', 'Land_Value', 'Total_Value', 'Year_Built', 'Sale_Amount', 'Sale_Date',
].join(',')
// Lincoln County, NC tax parcels
const LINCOLN = '/gis/lincoln/Server_OperationalSP/MapServer/6'
const LINCOLN_FIELDS = [
  'PIN', 'NAME1', 'NAME2', 'ADDRESS1', 'ADDRESS2', 'CITY', 'STATE', 'ZIP', 'PHYSICALADDR', 'ACRE', 'MAPPEDACRE', 'SBDIVN', 'LOTS',
  'PLATBK', 'PLATPG', 'DEEDBK', 'DEEDPG', 'DEEDYR', 'IMPROVALUE', 'LANDVALUE', 'TOTALVALUE', 'SDATE', 'SALEPRICE', 'VACANT', 'AKRDC6', 'DISTRICT',
].join(',')
const YORK_FIELDS = [
  'ParcelID', 'Owner1', 'Owner2', 'MailAddr1', 'MailAddr2', 'MailApt', 'MailCity', 'MailState', 'MailZip',
  'PropertyAddress', 'LegalDescription', 'TransferBook', 'TransferPage', 'DateSold', 'SalePrice',
  'AprLandVal', 'AprBldgVal', 'AprTotVal', 'GISSizeAC', 'LandUseDesc', 'ImprovedStatus', 'subdivision', 'NeighborhoodDesc', 'YearBuilt',
].join(',')

const MECK_FIELDS = [
  'parcelid', 'yearid', 'owner1firstname', 'owner1lastname', 'owner2firstname', 'owner2lastname',
  'billingaddress', 'billingaddress2', 'city', 'state', 'zipcode', 'location_address',
  'saleprice', 'saledate', 'deed_book', 'deed_page', 'totallandvalue', 'totalbuildingvalue',
  'totalmarketvalue', 'txt_vacantorimproved', 'landuse_description', 'neighborhood_description', 'legaldescription',
].join(',')

const SQ_FT_PER_ACRE = 43560
const clean = (s) => (s ?? '').toString().trim()
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null }
const acresOf = (f) => turf.area(f) / 4046.8564224

/* ---------- normalization: every parcel gets the same properties ---------- */

function normalizeMeck(f) {
  const a = f.properties
  const person = (first, last) => [clean(first), clean(last)].filter(Boolean).join(' ')
  const owners = [person(a.owner1firstname, a.owner1lastname), person(a.owner2firstname, a.owner2lastname)].filter(Boolean)
  const sale = a.saledate ? new Date(a.saledate) : null
  return {
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      id: clean(a.parcelid),
      county: 'Mecklenburg',
      owner: owners.join(' & '),
      mail: [clean(a.billingaddress), clean(a.billingaddress2), [clean(a.city), clean(a.state), clean(a.zipcode)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      address: clean(a.location_address),
      acres: acresOf(f),
      assessed: num(a.totalmarketvalue),
      land: num(a.totallandvalue),
      building: num(a.totalbuildingvalue),
      salePrice: num(a.saleprice),
      saleYear: sale ? sale.getFullYear() : null,
      saleMonth: sale ? sale.getMonth() + 1 : null,
      deed: a.deed_book ? `Book ${clean(a.deed_book)}, page ${clean(a.deed_page)}` : null,
      deedBook: clean(a.deed_book), deedPage: clean(a.deed_page),
      legal: clean(a.legaldescription),
      neighborhood: clean(a.neighborhood_description),
      landUse: clean(a.landuse_description),
      vacant: clean(a.txt_vacantorimproved).toUpperCase().startsWith('VAC'),
    },
  }
}

function normalizeCab(f) {
  const a = f.properties
  return {
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      id: clean(a.PIN14),
      county: 'Cabarrus',
      owner: [clean(a.AcctName1), clean(a.AcctName2)].filter(Boolean).join(' '),
      mail: [clean(a.MailAddr1), clean(a.MailAddr2), [clean(a.MailCity), clean(a.MailState), clean(a.MailZipCode)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      address: '',
      acres: num(a.CALCULATED_ACREAGE) || acresOf(f),
      assessed: num(a.AssessedValue),
      land: num(a.LandValue),
      building: num(a.BuildingValue),
      salePrice: num(a.SalePrice),
      saleYear: a.SaleYear || null,
      saleMonth: a.SaleMonth || null,
      deed: a.DeedBook ? `Book ${clean(a.DeedBook)}, page ${clean(a.DeedPage)}` : null,
      deedBook: clean(a.DeedBook), deedPage: clean(a.DeedPage),
      legal: clean(a.LegalDesc),
      neighborhood: clean(a.NBH_NAME),
      landUse: '',
      vacant: a.VacantOrImproved === 'V',
    },
  }
}

// York County, SC. Appraised value is the market figure; SC "assessed" value is a small tax-ratio number.
// Sales under $100 are nominal transfers (family, estate, corrective deeds), not market sales.
function normalizeYork(f) {
  const a = f.properties
  const price = num(a.SalePrice)
  const sold = a.DateSold ? new Date(a.DateSold) : null
  return {
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      id: clean(a.ParcelID),
      county: 'York',
      owner: [clean(a.Owner1), clean(a.Owner2)].filter(Boolean).join(' & '),
      mail: [clean(a.MailAddr1), clean(a.MailAddr2), clean(a.MailApt), [clean(a.MailCity), clean(a.MailState), clean(a.MailZip)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      address: clean(a.PropertyAddress),
      acres: num(a.GISSizeAC) || acresOf(f),
      assessed: num(a.AprTotVal),
      land: num(a.AprLandVal),
      building: num(a.AprBldgVal),
      salePrice: price >= 100 ? price : null,
      nominalSale: price != null && price > 0 && price < 100,
      saleYear: sold ? sold.getFullYear() : null,
      saleMonth: sold ? sold.getMonth() + 1 : null,
      deed: a.TransferBook ? `Book ${clean(a.TransferBook)}, page ${clean(a.TransferPage)}` : null,
      deedBook: clean(a.TransferBook), deedPage: clean(a.TransferPage),
      legal: clean(a.LegalDescription),
      neighborhood: clean(a.subdivision) || clean(a.NeighborhoodDesc),
      landUse: clean(a.LandUseDesc),
      vacant: clean(a.ImprovedStatus).toUpperCase() === 'VACANT',
      yearBuilt: num(a.YearBuilt) || null,
    },
  }
}

// Union County, NC. Sales under $100 or deeds without stamps are transfers, not market sales.
function normalizeUnion(f) {
  const a = f.properties
  const sale = (n) => {
    const price = num(a[`s${n}_SALESAMT`]), date = a[`s${n}_SALEDATE`]
    return date ? { price: price && price >= 100 ? price : null, date } : null
  }
  const s1 = sale(1)
  const sold = s1 ? new Date(s1.date) : null
  const noStamps = /NO STAMPS|FAMILY|NOT OPEN MARKET|AFFILIATED/i.test(a.s1_DEEDQUAL_CODEDESC || '')
  const land = num(a.FMV_LAND)
  return {
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      id: clean(a.PID),
      county: 'Union',
      owner: [clean(a.CURR_NAME1), clean(a.CURR_NAME2)].filter(Boolean).join(' & '),
      mail: [clean(a.CURR_ADDR1), clean(a.CURR_ADDR2), [clean(a.CURR_CITY), clean(a.CURR_STATE), clean(a.CURR_ZIPCODE)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      address: clean(a.PHYSSTRADD),
      acres: num(a.mapped_acres) || num(a.gross_acres) || acresOf(f),
      assessed: num(a.FMV_TOTAL),
      land: land > 0 ? land : null, // Union's land/building split is often blank
      building: land > 0 ? num(a.FMV_IMPRV) : null,
      salePrice: s1?.price && !noStamps ? s1.price : null,
      nominalSale: !!s1 && (!s1.price || noStamps),
      saleYear: sold ? sold.getFullYear() : null,
      saleMonth: sold ? sold.getMonth() + 1 : null,
      priorSales: [sale(2), sale(3)].filter((x) => x && x.price),
      deed: a.s1_DEED_BOOK ? `Book ${clean(a.s1_DEED_BOOK)}, page ${clean(a.s1_DEED_PAGE)}` : null,
      deedBook: clean(a.s1_DEED_BOOK), deedPage: clean(a.s1_DEED_PAGE),
      legal: clean(a.LEGDESC_1),
      neighborhood: clean(a.subdivision) || clean(a.NBHDNAME),
      landUse: clean(a.property_use),
      // Union records buildings only for homes and farms, so "no building on record" means vacant
      // only for those; commercial and industrial parcels aren't labeled either way.
      vacant: ['RES', 'FARM'].includes(clean(a.property_use).toUpperCase()) && !num(a.YEARBLT) && !clean(a.STRUCTTYPE),
      yearBuilt: num(a.YEARBLT) || null,
      taxDistrict: clean(a.DIST_TWN),
    },
  }
}

// Iredell County, NC. The sale fields hold the last sale; the deed fields hold the latest deed,
// which can be a later transfer, so the deed is tied to the sale only when their dates match.
export const iredellPin = (pin) => clean(pin).replace(/\.000$/, '')
function normalizeIredell(f) {
  const a = f.properties
  const price = num(a.Sales_Price)
  const m = clean(a.Sale_Date).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  const sold = m ? { y: +m[3], mo: +m[1], d: +m[2] } : null
  const dd = clean(a.DeedDate).match(/^(\d{4})(\d{2})(\d{2})/)
  const deedIsSale = !!(sold && dd && +dd[1] === sold.y && +dd[2] === sold.mo)
  const town = clean(a.CityLocationDescription)
  return {
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      id: iredellPin(a.PIN),
      county: 'Iredell',
      // Name holds every owner ("SMITH JOHN+MARY   SMITH MARY"); the first part names them all
      owner: clean(a.Name).split(/\s{2,}/)[0].replace(/\s*\+\s*/g, ' & '),
      mail: [clean(a.ADD1), clean(a.ADD2), clean(a.ADD3), [clean(a.CITY), clean(a.STATE), clean(a.ZIP)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      address: [clean(a.HouseNumber), clean(a.SDIR), clean(a.STREET), clean(a.STYPE), clean(a.ST_SUFFIX)].filter((x) => x && x !== '0').join(' '),
      acres: num(a.TaxAcres) || acresOf(f),
      assessed: num(a.Total_Value),
      land: num(a.Land_Value),
      building: num(a.Bldg_Value),
      salePrice: price >= 100 ? price : null,
      nominalSale: price != null && price > 0 && price < 100,
      saleYear: sold?.y || null,
      saleMonth: sold?.mo || null,
      deed: a.DWBook ? `Book ${clean(a.DWBook)}, page ${clean(a.DWPage)}${dd && !deedIsSale ? ` (recorded ${+dd[2]}/${dd[1]})` : ''}` : null,
      deedBook: deedIsSale ? clean(a.DWBook) : '', deedPage: deedIsSale ? clean(a.DWPage) : '',
      legal: [clean(a.SD_Name) && `${clean(a.SD_Name)}${clean(a.SD_Phase) ? ` phase ${clean(a.SD_Phase)}` : ''}`, clean(a.Lot) && `lot ${clean(a.Lot)}`, clean(a.Pb_Pg) && `plat ${clean(a.Pb_Pg)}`].filter(Boolean).join(', ') || clean(a.Description),
      neighborhood: clean(a.SD_Name),
      landUse: '', // Iredell publishes land use as numeric codes only
      vacant: !(num(a.Bldg_Value) > 0),
      yearBuilt: num(a.AYB) || null,
      taxDistrict: town && town !== '00' ? town : '',
    },
  }
}

// Catawba County, NC. Money fields are text ("$286,200") and dates are MM/DD/YY.
const dollars = (v) => num(clean(v).replace(/[$,]/g, ''))
export const mdy = (s) => {
  const m = clean(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/)
  if (!m) return null
  let y = +m[3]
  if (m[3].length === 2) y += y > (new Date().getFullYear() % 100) ? 1900 : 2000
  return { y, mo: +m[1], d: +m[2] }
}
function normalizeCatawba(f) {
  const a = f.properties
  const price = dollars(a.Sale_Amount)
  const sold = mdy(a.Sale_Date), deedOn = mdy(a.Deed_Date)
  const deedIsSale = !!(sold && deedOn && sold.y === deedOn.y && sold.mo === deedOn.mo)
  const town = clean(a.Tax_District)
  return {
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      id: clean(a.PIN),
      county: 'Catawba',
      // Name can hold several owners separated by runs of spaces; Name2 often repeats the second
      owner: [...new Set([...clean(a.Name).split(/\s{2,}/), clean(a.Name2)].filter(Boolean))].join(' & '),
      mail: [clean(a.Address), clean(a.Address2), [clean(a.City), clean(a.State), clean(a.Zip)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      address: [clean(a.Building_Number), clean(a.Street_Name), clean(a.Unit) && `#${clean(a.Unit)}`].filter((x) => x && x !== '0').join(' '),
      acres: num(a.Caculated_Acreage) || acresOf(f),
      assessed: dollars(a.Total_Value),
      land: dollars(a.Land_Value),
      building: dollars(a.Total_Buildings_Value),
      salePrice: price >= 100 ? price : null,
      nominalSale: price != null && price > 0 && price < 100,
      saleYear: sold?.y || null,
      saleMonth: sold?.mo || null,
      deed: a.Deed_Book ? `Book ${clean(a.Deed_Book)}, page ${clean(a.Deed_Page)}${deedOn && !deedIsSale ? ` (recorded ${deedOn.mo}/${deedOn.y})` : ''}` : null,
      deedBook: deedIsSale ? clean(a.Deed_Book) : '', deedPage: deedIsSale ? clean(a.Deed_Page) : '',
      legal: [clean(a.Subdivision) && `${clean(a.Subdivision)}${clean(a.Subdivision_Lots) ? ` lot ${clean(a.Subdivision_Lots)}` : ''}`, clean(a.Plat_Book) && `plat ${clean(a.Plat_Book)}/${clean(a.Plat_Page)}`].filter(Boolean).join(', '),
      neighborhood: clean(a.Subdivision),
      landUse: '',
      vacant: !(dollars(a.Total_Buildings_Value) > 0),
      yearBuilt: num(a.Year_Built) || null,
      taxDistrict: town && town !== 'COUNTY' ? town : '',
    },
  }
}

// Lincoln County, NC. The deed fields hold the latest deed; it is the sale's deed when the years match.
function normalizeLincoln(f) {
  const a = f.properties
  const price = num(a.SALEPRICE)
  const sold = mdy(a.SDATE)
  const deedIsSale = !!(sold && num(a.DEEDYR) === sold.y)
  return {
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      id: clean(a.PIN),
      county: 'Lincoln',
      // NAME1 can hold several owners separated by runs of spaces
      owner: [...clean(a.NAME1).split(/\s{2,}/), clean(a.NAME2)].filter(Boolean).join(' & '),
      mail: [clean(a.ADDRESS1), clean(a.ADDRESS2), [clean(a.CITY), clean(a.STATE), clean(a.ZIP)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      address: clean(a.PHYSICALADDR),
      acres: num(a.ACRE) || num(a.MAPPEDACRE) || acresOf(f),
      assessed: num(a.TOTALVALUE),
      land: num(a.LANDVALUE),
      building: num(a.IMPROVALUE),
      salePrice: price >= 100 ? price : null,
      nominalSale: price != null && price > 0 && price < 100,
      saleYear: sold?.y || null,
      saleMonth: sold?.mo || null,
      deed: a.DEEDBK ? `Book ${clean(a.DEEDBK)}, page ${clean(a.DEEDPG)}${a.DEEDYR && !deedIsSale ? ` (recorded ${a.DEEDYR})` : ''}` : null,
      deedBook: deedIsSale ? clean(a.DEEDBK) : '', deedPage: deedIsSale ? clean(a.DEEDPG) : '',
      legal: [clean(a.SBDIVN) && `${clean(a.SBDIVN)}${clean(a.LOTS) ? ` lot ${clean(a.LOTS)}` : ''}`, clean(a.PLATBK) && `plat ${clean(a.PLATBK)}/${clean(a.PLATPG)}`].filter(Boolean).join(', '),
      neighborhood: clean(a.SBDIVN),
      landUse: titleWord(a.AKRDC6),
      vacant: clean(a.VACANT).toUpperCase() === 'YES',
      taxDistrict: clean(a.DISTRICT),
    },
  }
}
const titleWord = (s) => clean(s).charAt(0) + clean(s).slice(1).toLowerCase()

// AllParcelData can hold one row per tax year; keep the newest.
const newestMeck = (features) => [...features].sort((x, y) => (y.properties.yearid || 0) - (x.properties.yearid || 0))[0]

/* ---------- lookups ---------- */

const pointQuery = (lng, lat, outFields) => ({
  geometry: `${lng},${lat}`,
  geometryType: 'esriGeometryPoint',
  inSR: 4326,
  spatialRel: 'esriSpatialRelIntersects',
  outFields,
  returnGeometry: true,
  outSR: 4326,
  f: 'geojson',
})

export async function parcelAtPoint([lng, lat]) {
  const [meck, cab, york, union, iredell, catawba, lincoln] = await Promise.allSettled([
    getJSON(`${MECK}/query`, pointQuery(lng, lat, MECK_FIELDS)),
    getJSON(`${CAB}/query`, pointQuery(lng, lat, '*')),
    getJSON(`${YORK}/query`, pointQuery(lng, lat, YORK_FIELDS)),
    getJSON(`${UNION}/query`, pointQuery(lng, lat, UNION_FIELDS)),
    getJSON(`${IREDELL}/query`, pointQuery(lng, lat, IREDELL_FIELDS)),
    getJSON(`${CATAWBA}/query`, pointQuery(lng, lat, CATAWBA_FIELDS)),
    getJSON(`${LINCOLN}/query`, pointQuery(lng, lat, LINCOLN_FIELDS)),
  ])
  if (meck.status === 'fulfilled' && meck.value.features?.length) return normalizeMeck(newestMeck(meck.value.features))
  if (cab.status === 'fulfilled' && cab.value.features?.length) return normalizeCab(cab.value.features[0])
  if (york.status === 'fulfilled' && york.value.features?.length) return normalizeYork(york.value.features[0])
  if (union.status === 'fulfilled' && union.value.features?.length) return normalizeUnion(union.value.features[0])
  if (iredell.status === 'fulfilled' && iredell.value.features?.length) return normalizeIredell(iredell.value.features[0])
  if (catawba.status === 'fulfilled' && catawba.value.features?.length) return normalizeCatawba(catawba.value.features[0])
  if (lincoln.status === 'fulfilled' && lincoln.value.features?.length) return normalizeLincoln(lincoln.value.features[0])
  if ([meck, cab, york, union, iredell, catawba, lincoln].every((r) => r.status === 'rejected')) throw new Error('Parcel services are not responding')
  return null
}

export async function searchParcels(term) {
  const t = term.trim().toUpperCase().replace(/'/g, "''")
  if (t.length < 3) return []
  const digits = t.replace(/[^0-9]/g, '')
  const looksLikePin = digits.length >= 6 && digits.length === t.replace(/[\s-]/g, '').length
  const looksLikeAddress = /^\d+\s+[A-Z]/.test(t)

  const meckWhere = looksLikePin
    ? `parcelid LIKE '${digits}%'`
    : looksLikeAddress
      ? `location_address LIKE '${t}%'`
      : `owner1lastname LIKE '%${t}%' OR owner2lastname LIKE '%${t}%'`
  const yorkWhere = looksLikePin
    ? `ParcelID LIKE '${digits}%'`
    : looksLikeAddress
      ? `UPPER(PropertyAddress) LIKE '${t}%'`
      : `UPPER(Owner1) LIKE '%${t}%' OR UPPER(Owner2) LIKE '%${t}%'`
  // Union parcel numbers can end in a letter ("08237008G")
  const unionWhere = looksLikePin || /^\d{5,}[A-Z]?$/.test(t.replace(/[\s-]/g, ''))
    ? `PID LIKE '${t.replace(/[\s-]/g, '')}%'`
    : looksLikeAddress
      ? `UPPER(PHYSSTRADD) LIKE '${t}%'`
      : `UPPER(CURR_NAME1) LIKE '%${t}%' OR UPPER(CURR_NAME2) LIKE '%${t}%'`
  // Iredell splits addresses into number and street name ("261", "W", "IREDELL", "AVE")
  const addr = t.match(/^(\d+)\s+(?:(?:N|S|E|W|NE|NW|SE|SW)\s+)?([A-Z0-9]+)/)
  const iredellWhere = looksLikePin
    ? `PIN LIKE '${digits.slice(0, 10)}%'`
    : looksLikeAddress && addr
      ? `HouseNumber = '${addr[1]}' AND UPPER(STREET) LIKE '${addr[2]}%'`
      : `UPPER(Name) LIKE '%${t}%'`
  const catawbaWhere = looksLikePin
    ? `PIN LIKE '${digits}%'`
    : looksLikeAddress && addr
      ? `Building_Number = '${addr[1]}' AND UPPER(Street_Name) LIKE '%${addr[2]}%'`
      : `UPPER(Name) LIKE '%${t}%' OR UPPER(Name2) LIKE '%${t}%'`
  const lincolnWhere = looksLikePin
    ? `PIN LIKE '${digits}%'`
    : looksLikeAddress
      ? `UPPER(PHYSICALADDR) LIKE '${t}%'`
      : `UPPER(NAME1) LIKE '%${t}%' OR UPPER(NAME2) LIKE '%${t}%'`
  const cabWhere = looksLikePin
    ? `PIN14 LIKE '${digits}%'`
    : `UPPER(AcctName1) LIKE '%${t}%' OR UPPER(AcctName2) LIKE '%${t}%'`

  const common = { returnGeometry: true, outSR: 4326, resultRecordCount: 15, f: 'geojson' }
  const [meck, cab, york, union, iredell, catawba, lincoln] = await Promise.allSettled([
    getJSON(`${MECK}/query`, { ...common, resultRecordCount: 40, where: meckWhere, outFields: MECK_FIELDS }),
    looksLikeAddress ? Promise.resolve({ features: [] }) : getJSON(`${CAB}/query`, { ...common, where: cabWhere, outFields: '*' }),
    getJSON(`${YORK}/query`, { ...common, where: yorkWhere, outFields: YORK_FIELDS }),
    getJSON(`${UNION}/query`, { ...common, where: unionWhere, outFields: UNION_FIELDS }),
    getJSON(`${IREDELL}/query`, { ...common, where: iredellWhere, outFields: IREDELL_FIELDS }),
    getJSON(`${CATAWBA}/query`, { ...common, where: catawbaWhere, outFields: CATAWBA_FIELDS }),
    getJSON(`${LINCOLN}/query`, { ...common, where: lincolnWhere, outFields: LINCOLN_FIELDS }),
  ])
  const out = []
  if (meck.status === 'fulfilled') {
    const byId = new Map()
    for (const f of meck.value.features || []) {
      const id = f.properties.parcelid
      if (!byId.has(id) || (f.properties.yearid || 0) > (byId.get(id).properties.yearid || 0)) byId.set(id, f)
    }
    for (const f of byId.values()) out.push(normalizeMeck(f))
  }
  if (cab.status === 'fulfilled') for (const f of cab.value.features || []) out.push(normalizeCab(f))
  if (york.status === 'fulfilled') for (const f of york.value.features || []) out.push(normalizeYork(f))
  if (union.status === 'fulfilled') for (const f of union.value.features || []) out.push(normalizeUnion(f))
  if (iredell.status === 'fulfilled') for (const f of iredell.value.features || []) out.push(normalizeIredell(f))
  if (catawba.status === 'fulfilled') for (const f of catawba.value.features || []) out.push(normalizeCatawba(f))
  if (lincoln.status === 'fulfilled') for (const f of lincoln.value.features || []) out.push(normalizeLincoln(f))
  if ([meck, cab, york, union, iredell, catawba, lincoln].every((r) => r.status === 'rejected')) throw new Error('Parcel search unavailable')
  return out.sort((a, b) => b.properties.acres - a.properties.acres).slice(0, 25)
}

export async function parcelLinesInView([w, s, e, n]) {
  const q = {
    geometry: `${w},${s},${e},${n}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: 4326,
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: true,
    outSR: 4326,
    geometryPrecision: 6,
    f: 'geojson',
  }
  const results = await Promise.allSettled([
    getJSON(`${MECK_LINES}/query`, { ...q, outFields: 'PID', resultRecordCount: 3000 }),
    getJSON(`${CAB}/query`, { ...q, outFields: 'PIN14', resultRecordCount: 2000 }),
    getJSON(`${YORK}/query`, { ...q, outFields: 'ParcelID', resultRecordCount: 2000 }),
    getJSON(`${UNION}/query`, { ...q, outFields: 'PID', resultRecordCount: 2000 }),
    getJSON(`${IREDELL}/query`, { ...q, outFields: 'PIN', resultRecordCount: 2000 }),
    getJSON(`${CATAWBA}/query`, { ...q, outFields: 'PIN', resultRecordCount: 1000 }),
    getJSON(`${LINCOLN}/query`, { ...q, outFields: 'PIN', resultRecordCount: 2500 }),
  ])
  const features = results.flatMap((r) => (r.status === 'fulfilled' ? r.value.features || [] : []))
  return { type: 'FeatureCollection', features }
}

/**
 * Other parcels recorded on the same deed. When a deed covers several parcels, the county
 * repeats the full sale price on each, so the price is for the group, not one parcel.
 * Returns null when there's nothing to check or only this parcel is on the deed.
 */
export async function deedGroup(parcel) {
  const p = parcel.properties
  if (!p.deedBook || !p.deedPage || !(p.salePrice > 0)) return null
  const esc = (v) => v.replace(/'/g, "''")
  const src = {
    Mecklenburg: { url: MECK, book: 'deed_book', page: 'deed_page', fields: MECK_FIELDS, norm: normalizeMeck },
    Cabarrus: { url: CAB, book: 'DeedBook', page: 'DeedPage', fields: '*', norm: normalizeCab },
    York: { url: YORK, book: 'TransferBook', page: 'TransferPage', fields: YORK_FIELDS, norm: normalizeYork },
    Union: { url: UNION, book: 's1_DEED_BOOK', page: 's1_DEED_PAGE', fields: UNION_FIELDS, norm: normalizeUnion },
    Iredell: { url: IREDELL, book: 'DWBook', page: 'DWPage', fields: IREDELL_FIELDS, norm: normalizeIredell },
    Catawba: { url: CATAWBA, book: 'Deed_Book', page: 'Deed_Page', fields: CATAWBA_FIELDS, norm: normalizeCatawba },
    Lincoln: { url: LINCOLN, book: 'DEEDBK', page: 'DEEDPG', fields: LINCOLN_FIELDS, norm: normalizeLincoln },
  }[p.county]
  if (!src) return null
  const d = await getJSON(`${src.url}/query`, {
    where: `${src.book} = '${esc(p.deedBook)}' AND ${src.page} = '${esc(p.deedPage)}'`,
    outFields: src.fields,
    returnGeometry: true,
    outSR: 4326,
    geometryPrecision: 6,
    resultRecordCount: 200,
    f: 'geojson',
  })
  const byId = new Map()
  for (const f of d.features || []) {
    const n = src.norm(f)
    // Mecklenburg keeps one row per tax year; any row will do for grouping.
    if (!byId.has(n.properties.id)) byId.set(n.properties.id, n.properties)
  }
  const group = [...byId.values()]
  if (group.length < 2) return null
  return {
    count: group.length,
    capped: (d.features || []).length >= 200,
    totalAcres: group.reduce((t, x) => t + (x.acres || 0), 0),
    totalValue: group.reduce((t, x) => t + (x.assessed || 0), 0),
    others: group.filter((x) => x.id !== p.id).map((x) => ({ id: x.id, address: x.address, acres: x.acres })),
  }
}

export { SQ_FT_PER_ACRE }
