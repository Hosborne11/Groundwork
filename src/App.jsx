import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import * as turf from '@turf/turf'
import { floodTiles, linesInView } from './lib/gis'
import { parcelAtPoint, parcelLinesInView } from './lib/parcels'
import { loadRezonings } from './lib/rezonings'
import { COUNTIES } from './lib/counties'
import { charlotteWaterLines } from './lib/charlotteWater'
import ParcelPanel from './components/ParcelPanel'
import Search from './components/Search'
import SideRail from './components/SideRail'
import { loadOpportunity, scoreHexes, DEFAULT_WEIGHTS, DEFAULT_EARLY_WEIGHTS, SCORE_COLORS, trendCollection } from './lib/opportunity'
import CountyPicker from './components/CountyPicker'
import AssemblyPanel, { combineParcels, siteId } from './components/AssemblyPanel'
import { loadCounties, countyAt } from './lib/counties'
import { terrainTiles } from './lib/terrain'
import { canopyTiles } from './lib/landcover'
import ExploreLayers from './components/ExploreLayers'
import { useCatalogLayers } from './lib/catalogLayers'
import { CATALOG } from './data/layerCatalog'
import { listLayers, saveLayer, deleteLayer, parseFile, prepare } from './lib/userLayers'
import { useTeam, usePoll, teamList, teamPut, teamRemove } from './lib/team'
import { refreshPlans, getPlan } from './lib/planStore'
import { searchParcels } from './lib/parcels'
import { useUserLayers } from './lib/userLayerMap'

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services'
const BASEMAPS = {
  imagery: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
  streets: [`${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`],
}
const LINE_MIN_ZOOM = 14.5
const PARCEL_MIN_ZOOM = 15.3

function loadSaved() {
  // 'sli:saved' is the key from before the rename; carry those parcels over.
  try { return JSON.parse(localStorage.getItem('groundwork:saved') || localStorage.getItem('sli:saved') || '[]') } catch { return [] }
}

export default function App() {
  const mapEl = useRef(null)
  const map = useRef(null)
  const [selected, setSelected] = useState(null)
  const [loadingParcel, setLoadingParcel] = useState(false)
  const [error, setError] = useState(null)
  const [basemap, setBasemap] = useState('imagery')
  const [layers, setLayers] = useState({ parcels: true, opportunity: false, schools: false, rezonings: true, sewer: true, water: true, flood: false, terrain: false, landcover: false })
  const [zoom, setZoom] = useState(11)
  const [saved, setSaved] = useState(loadSaved)
  const [menu, setMenu] = useState(null)
  const [mapReady, setMapReady] = useState(false)
  const [catalogOn, setCatalogOn] = useState([]) // Explore-catalog vector layers on the map
  const [catalogWaiting, setCatalogWaiting] = useState([])
  const [library, setLibrary] = useState([]) // Your Library: uploaded layers (this browser's, or the team's)
  const team = useTeam()
  const [teamError, setTeamError] = useState(null)
  // which library layers are switched on is each person's own choice, even for shared layers
  const layerOn = useRef((() => { try { return JSON.parse(localStorage.getItem('groundwork:layer-on') || '{}') } catch { return {} } })())
  const withOn = (l) => (l.id in layerOn.current ? { ...l, on: layerOn.current[l.id] } : l)
  const sortLib = (l) => l.map(withOn).sort((a, b) => a.added - b.added)
  useEffect(() => { if (!team) listLayers().then((l) => setLibrary(sortLib(l))).catch(() => {}) }, [team]) // eslint-disable-line react-hooks/exhaustive-deps
  const menuRef = useRef(null)
  menuRef.current = menu
  // opportunity map
  const [oppData, setOppData] = useState(undefined)
  const [oppWeights, setOppWeights] = useState(DEFAULT_WEIGHTS)
  const [oppSel, setOppSel] = useState(null)
  const showOpp = layers.opportunity || menu === 'opportunity'
  useEffect(() => { if (showOpp && oppData === undefined) loadOpportunity().then(setOppData) }, [showOpp, oppData])
  // Outlook has two views: what's hot now, and what's ahead of the curve (each with its own weights)
  const [oppView, setOppView] = useState('now')
  const [earlyWeights, setEarlyWeights] = useState(DEFAULT_EARLY_WEIGHTS)
  const oppScored = useMemo(() => (oppData ? scoreHexes(oppData, oppView === 'early' ? earlyWeights : oppWeights, oppView) : null), [oppData, oppWeights, earlyWeights, oppView])
  // trends view: one measure in one year
  const [oppMode, setOppMode] = useState('score')
  const [trendMetric, setTrendMetric] = useState('filed')
  const [trendYear, setTrendYear] = useState(null)
  const [trendScale, setTrendScale] = useState('all')
  const yearIx = trendYear ?? (oppData?.years ? oppData.years.length - 1 : 0)
  const oppFc = useMemo(() => {
    if (!oppData) return null
    return oppMode === 'trends' && oppData.years ? trendCollection(oppData, trendMetric, yearIx, trendScale) : oppScored?.fc
  }, [oppData, oppMode, trendMetric, yearIx, trendScale, oppScored])
  const [rezonings, setRezonings] = useState(null)
  // set when a parcel is opened from the Rezonings list, so the outlook grades the requested district
  const [fromPetition, setFromPetition] = useState(null)
  const [county, setCounty] = useState(null)
  const countiesRef = useRef(null)
  const keepCountyLabel = useRef(false)
  const editorRef = useRef(null) // set while the site plan editor is active; map clicks go to it
  // site assembly: several parcels combined for one site plan (Shift-click to add or remove)
  const [assembly, setAssembly] = useState([])
  const [assemblyOpen, setAssemblyOpen] = useState(false)
  const toggleAssembly = useCallback((feature) => {
    setAssembly((cur) => (cur.some((p) => p.properties.id === feature.properties.id) ? cur.filter((p) => p.properties.id !== feature.properties.id) : [...cur, feature]))
  }, [])
  const assemblyClick = useRef(null)
  assemblyClick.current = async (lngLat) => {
    try {
      const f = await parcelAtPoint(lngLat)
      if (f) toggleAssembly(f)
      else setError('No parcel here to add.')
    } catch (e) { setError(`Couldn't load that parcel: ${e.message}`) }
  }
  const [pendingPlan, setPendingPlan] = useState(null) // a saved plan to open once its parcel's panel loads // true right after 'Both counties', so the fly-to doesn't relabel it

  // this browser's own saved list is kept only while not connected to the team workspace
  useEffect(() => {
    if (team) return
    try { localStorage.setItem('groundwork:saved', JSON.stringify(saved)) } catch { /* storage off */ }
  }, [saved, team])
  // connected: the team workspace's saved parcels, plans, and layers replace this browser's, and
  // stay current (every minute and whenever the window regains focus)
  useEffect(() => { if (!team) { setSaved(loadSaved()); setTeamError(null) } }, [team])
  usePoll(!!team, () => {
    Promise.all([teamList('saved'), teamList('layer'), refreshPlans()])
      .then(([s, l]) => { setSaved(s.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))); setLibrary(sortLib(l)); setTeamError(null) })
      .catch((e) => setTeamError(e.message))
  })
  const shared = (p) => p?.catch?.((e) => setTeamError(e.message)) // report failed team writes
  const savedKey = (s) => `${s.feature?.properties?.county || ''}:${s.pin}`

  const selectParcel = useCallback(async (lngLat, knownFeature) => {
    setError(null)
    if (knownFeature?.properties?.id) {
      setSelected(knownFeature)
      map.current?.getSource('selected')?.setData(knownFeature)
      return
    }
    setLoadingParcel(true)
    try {
      const feature = await parcelAtPoint(lngLat)
      if (!feature) {
        setSelected(null)
        setError('No parcel here. Coverage is Mecklenburg, Cabarrus, York, Union, Iredell, Catawba, and Lincoln counties for now.')
        return
      }
      setSelected(feature)
      map.current?.getSource('selected')?.setData(feature)
    } catch (e) {
      setError(`Couldn't load that parcel: ${e.message}`)
    } finally {
      setLoadingParcel(false)
    }
  }, [])

  const flyToParcel = useCallback((feature) => {
    setFromPetition(null)
    const [w, s, e, n] = turf.bbox(feature)
    map.current?.fitBounds([[w, s], [e, n]], { padding: { top: 90, bottom: 80, left: 80, right: 460 }, maxZoom: 17 })
    selectParcel(null, feature)
  }, [selectParcel])

  // init map
  useEffect(() => {
    const m = new maplibregl.Map({
      container: mapEl.current,
      center: [-80.84, 35.23],
      zoom: 11,
      maxBounds: [[-81.8, 34.55], [-79.8, 35.9]],
      style: {
        version: 8,
        glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
        sources: {
          base: { type: 'raster', tiles: BASEMAPS.imagery, tileSize: 256, attribution: 'Esri, Maxar, Earthstar Geographics' },
          labels: { type: 'raster', tiles: [`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`], tileSize: 256 },
          parcels: { type: 'geojson', data: turf.featureCollection([]), attribution: 'Cabarrus County GIS' },
          flood: { type: 'raster', tiles: [floodTiles()], tileSize: 512, attribution: 'FEMA NFHL' },
          terrainSlope: { type: 'raster', tiles: [terrainTiles('Hillshade Multidirectional')], tileSize: 512, minzoom: 12, attribution: 'USGS 3DEP' },
          terrainContours: { type: 'raster', tiles: [terrainTiles('Preset 5ft Contour Interval')], tileSize: 512, minzoom: 14 },
          landcover: { type: 'raster', tiles: [canopyTiles()], tileSize: 512, minzoom: 10, attribution: 'USGS NLCD tree canopy' },
          sewer: { type: 'geojson', data: turf.featureCollection([]), attribution: 'City of Concord' },
          water: { type: 'geojson', data: turf.featureCollection([]) },
          selected: { type: 'geojson', data: turf.featureCollection([]) },
          rezonings: { type: 'geojson', data: turf.featureCollection([]), attribution: 'City of Charlotte' },
          counties: { type: 'geojson', data: turf.featureCollection([]), attribution: 'U.S. Census Bureau' },
          opportunity: { type: 'geojson', data: turf.featureCollection([]) },
          schools: { type: 'geojson', data: turf.featureCollection([]) },
          assembly: { type: 'geojson', data: turf.featureCollection([]) },
          schoolLabels: { type: 'geojson', data: turf.featureCollection([]) }, // separate, so a font outage can't hide the dots
          siteplan: { type: 'geojson', data: turf.featureCollection([]) },
          // labels get their own source: if the label font server is unreachable, only labels fail, not the plan
          siteplanLabels: { type: 'geojson', data: turf.featureCollection([]) },
          editStreets: { type: 'geojson', data: turf.featureCollection([]) },
          editDraw: { type: 'geojson', data: turf.featureCollection([]) },
          cltWater: { type: 'geojson', data: turf.featureCollection([]) },
          cltSewer: { type: 'geojson', data: turf.featureCollection([]), attribution: 'Charlotte Water (via rezoning reviews)' },
        },
        layers: [
          { id: 'base', type: 'raster', source: 'base' },
          { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.85 } },
          { id: 'county-casing', type: 'line', source: 'counties', paint: { 'line-color': '#14191E', 'line-width': 3, 'line-opacity': 0.3 } },
          { id: 'county-line', type: 'line', source: 'counties', paint: { 'line-color': '#FFFFFF', 'line-width': 1, 'line-opacity': 0.4, 'line-dasharray': [3, 2] } },
          { id: 'county-selected', type: 'line', source: 'counties', filter: ['==', ['get', 'GEOID'], ''], paint: { 'line-color': '#FFFFFF', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 12, 4] } },
          { id: 'flood', type: 'raster', source: 'flood', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.6 } },
          { id: 'landcover', type: 'raster', source: 'landcover', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.5 } },
          { id: 'terrainSlope', type: 'raster', source: 'terrainSlope', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.4 } },
          { id: 'terrainContours', type: 'raster', source: 'terrainContours', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.9 } },
          // opportunity hexagons: hotter = higher score; low scores fade so hot spots stand out
          { id: 'opp-fill', type: 'fill', source: 'opportunity', layout: { visibility: 'none' }, paint: {
            'fill-color': ['interpolate', ['linear'], ['get', 'score'], ...SCORE_COLORS.flat()],
            // no shading where there's little opportunity; deeper green as it grows
            'fill-opacity': ['interpolate', ['linear'], ['get', 'score'], 0, 0, 25, 0, 45, 0.18, 70, 0.45, 100, 0.72],
          } },
          { id: 'opp-line', type: 'line', source: 'opportunity', layout: { visibility: 'none' }, paint: { 'line-color': '#FFFFFF', 'line-opacity': ['interpolate', ['linear'], ['get', 'score'], 25, 0, 45, 0.25], 'line-width': 0.5 } },
          // site assembly: chosen parcels in orange, combined site outlined
          { id: 'assembly-fill', type: 'fill', source: 'assembly', filter: ['==', ['get', 'kind'], 'parcel'], paint: { 'fill-color': '#F59E0B', 'fill-opacity': 0.22 } },
          { id: 'assembly-parcel-line', type: 'line', source: 'assembly', filter: ['==', ['get', 'kind'], 'parcel'], paint: { 'line-color': '#F59E0B', 'line-width': 1.5, 'line-dasharray': [2, 1.5] } },
          { id: 'assembly-site-line', type: 'line', source: 'assembly', filter: ['==', ['get', 'kind'], 'site'], paint: { 'line-color': '#F59E0B', 'line-width': 3.5 } },
          // schools: blue dots, darker for higher grades; names when zoomed in
          { id: 'schools-dot', type: 'circle', source: 'schools', layout: { visibility: 'none' }, paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2, 12, 3.5, 15, 6],
            'circle-color': ['match', ['get', 'level'], 'Elementary', '#B9D3EE', 'Middle', '#86ADD9', 'High', '#5A86BE', '#9AA5AE'],
            'circle-stroke-color': '#14191E', 'circle-stroke-width': 1, 'circle-opacity': ['match', ['get', 'type'], 'Private', 0.55, 0.9],
          } },
          { id: 'schools-label', type: 'symbol', source: 'schoolLabels', minzoom: 12.5, layout: {
            visibility: 'none', 'text-field': ['get', 'name'], 'text-font': ['Open Sans Semibold'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9,
          }, paint: { 'text-color': '#FFFFFF', 'text-halo-color': 'rgba(28,42,51,0.85)', 'text-halo-width': 1.4 } },
          { id: 'opp-sel', type: 'line', source: 'opportunity', filter: ['==', ['get', 'id'], -1], paint: { 'line-color': '#E8B04A', 'line-width': 3 } },
          { id: 'parcels', type: 'line', source: 'parcels', minzoom: PARCEL_MIN_ZOOM, paint: { 'line-color': '#FFFFFF', 'line-opacity': 0.32, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.4, 18, 1] } },
          { id: 'water', type: 'line', source: 'water', minzoom: LINE_MIN_ZOOM, paint: { 'line-color': '#2F7DE1', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1.5, 18, 4] } },
          { id: 'cltWater', type: 'line', source: 'cltWater', minzoom: 13, paint: { 'line-color': '#2F7DE1', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 18, 5], 'line-opacity': 0.75, 'line-dasharray': [1.5, 1] } },
          { id: 'cltSewer', type: 'line', source: 'cltSewer', minzoom: 13, paint: { 'line-color': '#38A169', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 18, 5], 'line-opacity': 0.75, 'line-dasharray': [1.5, 1], 'line-offset': 3 } },
          { id: 'sewer', type: 'line', source: 'sewer', minzoom: LINE_MIN_ZOOM, paint: { 'line-color': '#38A169', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1.5, 18, 4] } },
          { id: 'rezonings-fill', type: 'fill', source: 'rezonings', minzoom: 11, filter: ['in', ['get', 'kind'], ['literal', ['active', 'approved']]], paint: { 'fill-color': ['match', ['get', 'kind'], 'active', '#F2A81D', '#A78BFA'], 'fill-opacity': 0.18 } },
          { id: 'rezonings-line', type: 'line', source: 'rezonings', minzoom: 11, filter: ['in', ['get', 'kind'], ['literal', ['active', 'approved']]], paint: { 'line-color': ['match', ['get', 'kind'], 'active', '#F2A81D', '#A78BFA'], 'line-width': 2, 'line-dasharray': [2, 1.5] } },
          // concept site plan: fills, then edges, center stripes, and labels
          { id: 'siteplan-fill', type: 'fill', source: 'siteplan', filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]], paint: {
            // plat style: translucent lot tiers, asphalt streets, muted water and open space
            'fill-color': ['match', ['get', 'kind'],
              'lot', ['match', ['get', 'type'], 0, '#E3B341', 1, '#D9773E', 2, '#4FAE8B', '#E3B341'],
              'road', '#2B3138', 'alley', '#2B3138', 'parking', '#262C32',
              'pond', '#2D6E8E', 'park', '#4E9C74', 'green', '#4E9C74', 'flood', '#2D6E8E', 'building', '#7D8792',
              ['to-color', ['get', 'fill'], '#FFFFFF']],
            'fill-opacity': ['match', ['get', 'kind'], 'lot', 0.42, 'road', 0.95, 'alley', 0.9, 'parking', 0.9, 'pond', 0.78, 'park', 0.45, 'green', 0.18, 'flood', 0.28, 'building', 0.92, 0.3],
          } },
          { id: 'siteplan-edges', type: 'line', source: 'siteplan', filter: ['in', ['get', 'kind'], ['literal', ['road', 'pond', 'park', 'flood', 'building']]], paint: {
            'line-color': ['match', ['get', 'kind'], 'road', '#4A5560', 'alley', '#4A5560', 'pond', '#6FB3D2', 'park', '#6FC096', 'flood', '#6FB3D2',
              'lot', ['match', ['get', 'type'], 0, '#F2CD6B', 1, '#EE9A62', 2, '#79CFAE', '#F2CD6B'], '#C9D1D8'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 17, ['match', ['get', 'kind'], 'pond', 1.4, 'road', 1, 1]],
            'line-opacity': 0.95,
          } },
          { id: 'siteplan-soft-edges', type: 'line', source: 'siteplan', filter: ['in', ['get', 'kind'], ['literal', ['green', 'flood']]], paint: {
            'line-color': ['match', ['get', 'kind'], 'flood', '#6FB3D2', '#6FC096'], 'line-width': 1, 'line-opacity': 0.75, 'line-dasharray': [3, 2],
          } },
          { id: 'siteplan-line', type: 'line', source: 'siteplan', filter: ['==', ['get', 'kind'], 'lot'], paint: {
            'line-color': '#FFFFFF', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 16, 1, 18, 2],
          } },
          { id: 'siteplan-driveway', type: 'line', source: 'siteplan', minzoom: 15.5, filter: ['==', ['get', 'kind'], 'driveway'], layout: { 'line-cap': 'butt' }, paint: {
            'line-color': '#5E6873', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 16, 2, 19, 14], 'line-opacity': 0.9,
          } },
          { id: 'siteplan-centerline', type: 'line', source: 'siteplan', minzoom: 15.5, filter: ['==', ['get', 'kind'], 'centerline'], paint: {
            'line-color': '#C9D1D8', 'line-width': ['interpolate', ['linear'], ['zoom'], 16, 0.6, 18, 1.2], 'line-dasharray': [5, 4], 'line-opacity': 0.45,
          } },
          { id: 'siteplan-lot-labels', type: 'symbol', source: 'siteplanLabels', minzoom: 16, filter: ['==', ['get', 'kind'], 'lot-label'],
            // lot number; its frontage × depth too when zoomed in close
            layout: { 'text-field': ['step', ['zoom'], ['get', 'label'], 17, ['format', ['get', 'label'], {}, '\n', {}, ['get', 'dims'], { 'font-scale': 0.78 }]],
              'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16, 9, 18, 13], 'text-allow-overlap': false },
            paint: { 'text-color': '#F2F4F5', 'text-halo-color': 'rgba(20,25,30,0.85)', 'text-halo-width': 1.2 } },
          // street lengths along each street
          { id: 'siteplan-street-len', type: 'symbol', source: 'siteplanLabels', minzoom: 16, filter: ['==', ['get', 'kind'], 'street-len'],
            layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16, 10, 18, 12], 'text-offset': [0, -0.9] },
            paint: { 'text-color': '#E8B04A', 'text-halo-color': 'rgba(20,25,30,0.9)', 'text-halo-width': 1.5 } },
          { id: 'siteplan-area-labels', type: 'symbol', source: 'siteplanLabels', minzoom: 14.5, filter: ['==', ['get', 'kind'], 'area-label'],
            layout: { 'text-field': ['get', 'label'], 'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 15, 11, 18, 14], 'text-max-width': 8, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 3] },
            paint: { 'text-color': '#FFFFFF', 'text-halo-color': 'rgba(28,42,51,0.85)', 'text-halo-width': 1.5 } },
          // editor: street centerlines (wide invisible line for easy clicking), selection, drawing preview
          { id: 'edit-streets-hit', type: 'line', source: 'editStreets', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 } },
          { id: 'edit-streets', type: 'line', source: 'editStreets', paint: { 'line-color': '#FFFFFF', 'line-width': 1.5, 'line-dasharray': [3, 2] } },
          { id: 'edit-streets-sel', type: 'line', source: 'editStreets', filter: ['==', ['get', 'selected'], true], paint: { 'line-color': '#E8B04A', 'line-width': 6, 'line-opacity': 0.9 } },
          { id: 'edit-lot-sel', type: 'line', source: 'editDraw', filter: ['==', ['get', 'kind'], 'lot-sel'], paint: { 'line-color': '#E8B04A', 'line-width': 3 } },
          { id: 'edit-draw-line', type: 'line', source: 'editDraw', filter: ['==', ['get', 'kind'], 'draw'], paint: { 'line-color': '#E8B04A', 'line-width': 3, 'line-dasharray': [2, 1] } },
          { id: 'edit-draw-pts', type: 'circle', source: 'editDraw', filter: ['==', ['get', 'kind'], 'vertex'], paint: { 'circle-radius': 4.5, 'circle-color': '#FFFFFF', 'circle-stroke-color': '#E8B04A', 'circle-stroke-width': 2 } },
          // direct editing: the site boundary, draggable lot lines, and handles
          { id: 'edit-boundary', type: 'line', source: 'editDraw', filter: ['==', ['get', 'kind'], 'boundary'], paint: { 'line-color': '#E8B04A', 'line-width': 2.5, 'line-dasharray': [3, 1.5] } },
          { id: 'edit-lotlines', type: 'line', source: 'editDraw', filter: ['==', ['get', 'kind'], 'lotline'], paint: { 'line-color': '#FFFFFF', 'line-width': 1.2, 'line-opacity': 0.55 } },
          { id: 'edit-lotline-active', type: 'line', source: 'editDraw', filter: ['==', ['get', 'kind'], 'lotline-active'], paint: { 'line-color': '#E8B04A', 'line-width': 3.5 } },
          { id: 'edit-handles', type: 'circle', source: 'editDraw', filter: ['==', ['get', 'kind'], 'handle'], paint: {
            'circle-radius': ['case', ['get', 'soft'], 6, 5.5], 'circle-color': '#FFFFFF', 'circle-stroke-color': '#1C2A33', 'circle-stroke-width': 2,
          } },
          { id: 'selected-fill', type: 'fill', source: 'selected', paint: { 'fill-color': '#E8B04A', 'fill-opacity': 0.06 } },
          { id: 'selected-line', type: 'line', source: 'selected', paint: { 'line-color': '#E8B04A', 'line-width': 2 } },
        ],
      },
    })
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')
    m.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }), 'bottom-right')
    m.on('zoomend', () => setZoom(m.getZoom()))
    const detectCounty = () => {
      if (keepCountyLabel.current) { keepCountyLabel.current = false; return }
      const c = m.getCenter()
      const id = countyAt(countiesRef.current, [c.lng, c.lat])
      setCounty(id)
      m.setFilter('county-selected', ['==', ['get', 'GEOID'], id || ''])
    }
    m.on('moveend', detectCounty)
    m.on('load', () => {
      setMapReady(true)
      loadCounties().then((fc) => { countiesRef.current = fc; m.getSource('counties')?.setData(fc); detectCounty() }).catch(() => {})
      loadRezonings().then((r) => { m.getSource('rezonings')?.setData(r.all); setRezonings(r) }).catch(() => {})
      charlotteWaterLines().then(({ water, sewer }) => {
        m.getSource('cltWater')?.setData(water)
        m.getSource('cltSewer')?.setData(sewer)
      }).catch(() => {})
    })
    m.on('dblclick', (e) => { if (editorRef.current) { e.preventDefault(); editorRef.current.dblclick?.(e) } })
    m.on('mousemove', (e) => editorRef.current?.move?.(e))
    // press-and-drag on a selected pond or park moves it instead of panning the map
    let dragging = false
    m.on('mousedown', (e) => { if (editorRef.current?.mousedown?.(e)) { dragging = true; m.dragPan.disable() } })
    m.on('mouseup', (e) => { if (dragging) { dragging = false; m.dragPan.enable(); editorRef.current?.mouseup?.(e) } })
    m.on('click', (e) => {
      if (editorRef.current) { editorRef.current.click(e); return } // the site plan editor handles clicks
      if (menuRef.current === 'opportunity') { // with the Opportunity panel open, clicks pick hexagons
        const hex = m.queryRenderedFeatures(e.point, { layers: ['opp-fill'] })[0]
        setOppSel(hex ? hex.properties.id : null)
        return
      }
      if (e.originalEvent?.shiftKey) { assemblyClick.current([e.lngLat.lng, e.lngLat.lat]); return } // add to / remove from the site
      setFromPetition(null)
      selectParcel([e.lngLat.lng, e.lngLat.lat])
    })
    m.boxZoom.disable() // Shift-click adds parcels to a site assembly instead of drawing a zoom box
    if (new URLSearchParams(location.search).get('debug') === 'map') window.__gwMap = m // opt-in hook for testing
    map.current = m
    return () => m.remove()
  }, [selectParcel])

  // basemap swap
  useEffect(() => {
    const m = map.current
    if (!m) return
    const apply = () => {
      m.getSource('base')?.setTiles(BASEMAPS[basemap])
      m.setLayoutProperty('labels', 'visibility', basemap === 'imagery' ? 'visible' : 'none')
    }
    m.isStyleLoaded() ? apply() : m.once('idle', apply) // 'load' may have already fired; 'idle' always comes
  }, [basemap])

  // layer visibility
  useEffect(() => {
    const m = map.current
    if (!m) return
    const apply = () => {
      for (const id of ['opp-fill', 'opp-line']) m.setLayoutProperty(id, 'visibility', layers.opportunity || menuRef.current === 'opportunity' ? 'visible' : 'none')
      for (const id of ['parcels', 'sewer', 'water', 'flood']) {
        m.setLayoutProperty(id, 'visibility', layers[id] ? 'visible' : 'none')
      }
      for (const id of ['terrainSlope', 'terrainContours']) m.setLayoutProperty(id, 'visibility', layers.terrain ? 'visible' : 'none')
      m.setLayoutProperty('landcover', 'visibility', layers.landcover ? 'visible' : 'none')
      m.setLayoutProperty('cltSewer', 'visibility', layers.sewer ? 'visible' : 'none')
      m.setLayoutProperty('cltWater', 'visibility', layers.water ? 'visible' : 'none')
      for (const id of ['rezonings-fill', 'rezonings-line']) {
        m.setLayoutProperty(id, 'visibility', layers.rezonings ? 'visible' : 'none')
      }
    }
    m.isStyleLoaded() ? apply() : m.once('idle', apply) // 'load' may have already fired; 'idle' always comes
  }, [layers])

  // utility lines for the current view
  useEffect(() => {
    const m = map.current
    if (!m) return
    let timer
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        if (m.getZoom() < LINE_MIN_ZOOM) return
        const b = m.getBounds()
        const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
        if (layers.parcels && m.getZoom() >= PARCEL_MIN_ZOOM) {
          try { m.getSource('parcels')?.setData(await parcelLinesInView(bbox)) } catch { /* keep previous lines */ }
        }
        for (const which of ['sewer', 'water']) {
          if (!layers[which]) continue
          try { m.getSource(which)?.setData(await linesInView(which, bbox)) } catch { /* keep previous lines */ }
        }
      }, 350)
    }
    m.on('moveend', refresh)
    refresh()
    return () => { m.off('moveend', refresh); clearTimeout(timer) }
  }, [layers])

  const flyToCounty = (id) => {
    const m = map.current
    const fc = countiesRef.current
    if (!m || !fc) return
    const feats = id === 'all' ? fc.features : fc.features.filter((f) => f.properties.GEOID === id)
    if (!feats.length) return
    const [w, s, e, n] = turf.bbox(turf.featureCollection(feats))
    const narrow = m.getContainer().clientWidth < 760
    const padding = narrow
      ? { top: 80, bottom: 90, left: 24, right: 24 }
      : { top: 80, bottom: 40, left: 76 + 40 + (menu ? 320 : 0), right: selected ? 460 : 40 } // 76 = side rail width
    if (id === 'all') {
      keepCountyLabel.current = true
      m.setFilter('county-selected', ['in', ['get', 'GEOID'], ['literal', feats.map((f) => f.properties.GEOID)]])
    } else {
      m.setFilter('county-selected', ['==', ['get', 'GEOID'], id])
    }
    setCounty(id)
    m.fitBounds([[w, s], [e, n]], { padding, duration: 1200 })
  }

  // What the site plan editor needs from the map
  const editor = useMemo(() => ({
    register: (handlers) => {
      editorRef.current = handlers
      const m = map.current
      if (!m) return
      if (handlers) { m.doubleClickZoom.disable(); m.getCanvas().style.cursor = 'crosshair' }
      else { m.doubleClickZoom.enable(); m.getCanvas().style.cursor = ''; m.getSource('editStreets')?.setData(turf.featureCollection([])); m.getSource('editDraw')?.setData(turf.featureCollection([])) }
    },
    setOverlay: ({ streets, draw }) => {
      const m = map.current
      m?.getSource('editStreets')?.setData(streets || turf.featureCollection([]))
      m?.getSource('editDraw')?.setData(draw || turf.featureCollection([]))
    },
    // what's under a click: a street (by id) first, otherwise a lot
    pick: (point) => {
      const m = map.current
      if (!m) return null
      const box = [[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]]
      const st = m.queryRenderedFeatures(box, { layers: ['edit-streets-hit'] })[0]
      if (st) return { street: st.properties.id }
      const hit = m.queryRenderedFeatures(box, { layers: ['siteplan-fill'] }).find((f) => ['lot', 'pond', 'park'].includes(f.properties.kind))
      if (!hit) return null
      if (hit.properties.kind === 'lot') return { lot: hit.properties.n }
      return { [hit.properties.kind]: hit.properties.id }
    },
    setCursor: (c) => { if (map.current) map.current.getCanvas().style.cursor = c },
    // screen position of a map point, for grabbing handles and lot lines
    project: (ll) => map.current?.project(ll),
    // picture of the map framed on `feature` (for the site report); restores the view afterward
    snapshot: (feature) => new Promise((resolve) => {
      const m = map.current; if (!m) return resolve(null)
      const before = { center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() }
      const done = (url) => { m.jumpTo(before); resolve(url) }
      const timer = setTimeout(() => done(null), 12000) // tiles never settled
      m.fitBounds(turf.bbox(feature), { padding: 60, maxZoom: 17.5, duration: 0 })
      m.once('idle', () => {
        // capture inside a render, while the drawing buffer still holds the frame
        m.once('render', () => {
          clearTimeout(timer)
          try { done(m.getCanvas().toDataURL('image/jpeg', 0.85)) } catch { done(null) } // imagery without CORS would taint the canvas
        })
        m.triggerRepaint()
      })
    }),
    // archived imagery over the base map (or back to today's with null)
    showImagery: (tiles) => {
      const m = map.current; if (!m) return
      if (m.getLayer('wayback')) m.removeLayer('wayback')
      if (m.getSource('wayback')) m.removeSource('wayback')
      if (!tiles) return
      m.addSource('wayback', { type: 'raster', tiles: [tiles], tileSize: 256, maxzoom: 19, attribution: 'Esri World Imagery Wayback' })
      m.addLayer({ id: 'wayback', type: 'raster', source: 'wayback' }, 'labels')
    },
    // nearby land sales as points labeled with price per acre (or clear them with null)
    showComps: (fc) => {
      const m = map.current; if (!m) return
      const empty = { type: 'FeatureCollection', features: [] }
      if (!m.getSource('comps')) {
        m.addSource('comps', { type: 'geojson', data: empty })
        m.addLayer({ id: 'comps-dot', type: 'circle', source: 'comps', paint: {
          'circle-radius': ['case', ['get', 'hot'], 8, ['interpolate', ['linear'], ['zoom'], 10, 3.5, 15, 6]],
          'circle-color': '#F1E3B8', 'circle-stroke-color': ['case', ['get', 'hot'], '#E8B04A', '#14191E'], 'circle-stroke-width': ['case', ['get', 'hot'], 3, 1.5] } })
        m.addLayer({ id: 'comps-label', type: 'symbol', source: 'comps', minzoom: 12.5, layout: {
          'text-field': ['get', 'label'], 'text-font': ['Open Sans Semibold'], 'text-size': 11, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-allow-overlap': false },
          paint: { 'text-color': '#F1E3B8', 'text-halo-color': 'rgba(20,25,30,0.9)', 'text-halo-width': 1.4 } })
      }
      m.getSource('comps').setData(fc || empty)
    },
    // outline rezoning precedents (or clear them with null); fit the view to include `focus`
    showPrecedents: (fc, focus) => {
      const m = map.current; if (!m) return
      const empty = { type: 'FeatureCollection', features: [] }
      if (!m.getSource('precedents')) {
        m.addSource('precedents', { type: 'geojson', data: empty })
        m.addLayer({ id: 'precedents-fill', type: 'fill', source: 'precedents', paint: { 'fill-color': '#7C3AED', 'fill-opacity': ['case', ['get', 'active'], 0.35, 0.15] } })
        m.addLayer({ id: 'precedents-line', type: 'line', source: 'precedents', paint: { 'line-color': '#7C3AED', 'line-width': ['case', ['get', 'active'], 3, 1.5] } })
      }
      m.getSource('precedents').setData(fc || empty)
      if (focus) m.fitBounds(turf.bbox(focus), { padding: { top: 80, bottom: 80, left: 80, right: 460 }, maxZoom: 15, duration: 900 })
    },
  }), [])

  useEffect(() => {
    const m = map.current
    if (!m) return
    const apply = () => {
      m.getSource('opportunity')?.setData(oppFc || turf.featureCollection([]))
      for (const id of ['opp-fill', 'opp-line']) m.setLayoutProperty(id, 'visibility', showOpp ? 'visible' : 'none')
      m.setFilter('opp-sel', ['==', ['get', 'id'], showOpp && oppSel != null ? oppSel : -1])
    }
    m.isStyleLoaded() ? apply() : m.once('idle', apply) // 'load' may have already fired; 'idle' always comes
  }, [oppFc, showOpp, oppSel])

  // schools: loaded with the opportunity data; shown with the Opportunity panel or the Schools layer
  const showSchools = layers.schools || menu === 'opportunity'
  useEffect(() => { if (layers.schools && oppData === undefined) loadOpportunity().then(setOppData) }, [layers.schools, oppData])
  useEffect(() => {
    const m = map.current
    if (!m) return
    const apply = () => {
      const pts = (oppData?.schools || []).map((x) => turf.point([x.lng, x.lat], { name: x.name, level: x.level.split(' & ').pop(), type: x.type }))
      m.getSource('schools')?.setData(turf.featureCollection(pts))
      m.getSource('schoolLabels')?.setData(turf.featureCollection(pts))
      for (const id of ['schools-dot', 'schools-label']) m.setLayoutProperty(id, 'visibility', showSchools ? 'visible' : 'none')
    }
    m.isStyleLoaded() ? apply() : m.once('idle', apply) // 'load' may have already fired; 'idle' always comes
  }, [oppData, showSchools])

  useEffect(() => {
    const m = map.current
    if (!m) return
    const apply = () => {
      const feats = assembly.map((p) => turf.feature(p.geometry, { kind: 'parcel' }))
      const site = assembly.length > 1 ? combineParcels(assembly) : null
      if (site) feats.push(turf.feature(site.geometry, { kind: 'site' }))
      m.getSource('assembly')?.setData(turf.featureCollection(feats))
    }
    m.isStyleLoaded() ? apply() : m.once('idle', apply)
  }, [assembly])

  const drawPlan = useCallback((fc) => {
    const m = map.current
    if (!m) return
    const feats = fc?.features || []
    const isLabel = (f) => f.geometry.type === 'Point' || f.properties.kind === 'street-len' // labels live in their own source
    m.getSource('siteplan')?.setData(turf.featureCollection(feats.filter((f) => !isLabel(f))))
    m.getSource('siteplanLabels')?.setData(turf.featureCollection(feats.filter(isLabel)))
    // fade the pink selection fill while a sketch is showing so the lots read clearly
    m.setPaintProperty('selected-fill', 'fill-opacity', fc ? 0 : 0.06)
  }, [])

  const isSaved = !!selected && saved.some((s) => s.pin === selected.properties.id)
  const toggleSave = () => {
    if (!selected) return
    const p = selected.properties
    const item = { pin: p.id, owner: p.owner, acres: p.acres, feature: selected, savedAt: Date.now() }
    if (team) shared(isSaved ? teamRemove('saved', savedKey(item)) : teamPut('saved', savedKey(item), item))
    setSaved((list) => isSaved ? list.filter((s) => s.pin !== p.id) : [item, ...list])
  }
  const removeSaved = (pin) => {
    const item = saved.find((s) => s.pin === pin)
    if (team && item) shared(teamRemove('saved', savedKey(item)))
    setSaved((l) => l.filter((s) => s.pin !== pin))
  }

  const openPlan = (p) => {
    setMenu(null)
    setPendingPlan({ id: p.id, parcelId: p.parcel.id })
    if (p.parcel.parts) { // a plan across several parcels: rebuild the site assembly
      setAssembly(p.parcel.parts); setAssemblyOpen(true); setSelected(null)
      const [w, s, e, n] = turf.bbox(p.parcel.feature)
      map.current?.fitBounds([[w, s], [e, n]], { padding: { top: 90, bottom: 80, left: 80, right: 460 }, maxZoom: 17 })
    } else flyToParcel(p.parcel.feature)
  }

  // share links: ?parcel=County:ID opens a parcel; ?plan=ID opens a team plan
  useEffect(() => {
    if (!mapReady) return
    const q = new URLSearchParams(location.search)
    const link = q.get('parcel'), planId = q.get('plan')
    if (link) {
      const i = link.indexOf(':'), county = i > 0 ? link.slice(0, i) : '', pin = i > 0 ? link.slice(i + 1) : link
      searchParcels(pin)
        .then((list) => {
          const f = list.find((x) => x.properties.id === pin && (!county || x.properties.county === county))
          if (f) flyToParcel(f); else setError(`Couldn't find parcel ${pin} from that link.`)
        })
        .catch((e) => setError(`Couldn't open the linked parcel: ${e.message}`))
    }
    if (planId) {
      getPlan(planId)
        .then((p) => { if (p) openPlan(p); else setError(team ? 'That plan was deleted or isn’t in the team workspace.' : 'That link is to a team plan. Connect to the team workspace (Account, bottom left) to open it.') })
        .catch((e) => setError(`Couldn't open the linked plan: ${e.message}`))
    }
  }, [mapReady]) // eslint-disable-line react-hooks/exhaustive-deps

  const closePanel = () => {
    setSelected(null)
    map.current?.getSource('selected')?.setData(turf.featureCollection([]))
  }

  // Explore catalog: built-in layers use `layers`; the rest are drawn by the catalog loader
  useCatalogLayers(map, mapReady, catalogOn, setCatalogWaiting)
  useUserLayers(map, mapReady, library)
  const lib = {
    add: async (file) => {
      const layer = prepare(await parseFile(file), file.name, library.length)
      if (team) await teamPut('layer', layer.id, layer)
      else await saveLayer(layer).catch(() => { throw new Error('The browser wouldn’t store it (storage may be full or blocked).') })
      setLibrary((l) => [...l, layer])
      map.current?.fitBounds([[layer.bbox[0], layer.bbox[1]], [layer.bbox[2], layer.bbox[3]]], { padding: 80, maxZoom: 16, duration: 0 })
    },
    update: (id, patch) => setLibrary((l) => l.map((x) => {
      if (x.id !== id) return x
      const n = { ...x, ...patch }
      if ('on' in patch) { layerOn.current[id] = patch.on; try { localStorage.setItem('groundwork:layer-on', JSON.stringify(layerOn.current)) } catch { /* storage off */ } }
      if (!team) saveLayer(n).catch(() => {})
      else if (Object.keys(patch).some((k) => k !== 'on')) shared(teamPut('layer', id, n)) // a rename or color change is shared; on/off isn't
      return n
    })),
    remove: (id) => { if (team) shared(teamRemove('layer', id)); else deleteLayer(id).catch(() => {}); setLibrary((l) => l.filter((x) => x.id !== id)) },
    zoom: (l) => map.current?.fitBounds([[l.bbox[0], l.bbox[1]], [l.bbox[2], l.bbox[3]]], { padding: 80, maxZoom: 16 }),
    shared: !!team,
  }
  const catalogIsOn = (id) => { const l = CATALOG.find((x) => x.id === id); return l?.kind === 'builtin' ? !!layers[l.key] : catalogOn.includes(id) }
  const catalogSet = (id, on) => {
    const l = CATALOG.find((x) => x.id === id)
    if (!l) return
    if (l.kind === 'builtin') setLayers((cur) => ({ ...cur, [l.key]: on }))
    else setCatalogOn((cur) => (on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id)))
  }

  return (
    <div className={`app ${menu ? 'menu-open' : ''}`}>
      <div ref={mapEl} className="map" />

      <header className="topbar">
        <div className="brand">
          <span className="brand-name">Groundwork</span>
        </div>
        <CountyPicker current={county} onPick={flyToCounty} />
        <Search onPick={flyToParcel} />
      </header>

      {menu === 'explore' && <ExploreLayers isOn={catalogIsOn} setOn={catalogSet} onClose={() => setMenu(null)} waiting={catalogWaiting} library={library} lib={lib} />}

      <SideRail
        open={menu}
        setOpen={setMenu}
        basemap={basemap}
        setBasemap={setBasemap}
        layers={layers}
        setLayers={setLayers}
        zoom={zoom}
        lineMinZoom={LINE_MIN_ZOOM}
        parcelMinZoom={PARCEL_MIN_ZOOM}
        saved={saved}
        onPickSaved={(s) => { setMenu(null); flyToParcel(s.feature) }}
        onOpenPlan={openPlan}
        onRemoveSaved={removeSaved}
        team={team}
        teamError={teamError}
        local={{ saved: loadSaved, layers: listLayers }}
        rezonings={rezonings}
        opportunity={{
          data: oppData, scored: oppScored, weights: oppWeights, setWeights: setOppWeights, selected: oppSel,
          mode: oppMode, setMode: setOppMode, metric: trendMetric, setMetric: setTrendMetric, yearIx, setYearIx: setTrendYear,
          view: oppView, setView: setOppView, earlyWeights, setEarlyWeights,
          scale: trendScale, setScale: setTrendScale,
          county: COUNTIES.find((c) => c.id === county)?.name || null,
          onSelect: (id, fly) => {
            setOppSel(id)
            const x = id != null && oppScored?.byId[id]
            if (fly && x) {
              const [w, s, e, n] = turf.bbox(turf.polygon([x.h.g]))
              map.current?.fitBounds([[w, s], [e, n]], { padding: { top: 120, bottom: 120, left: 440, right: 120 }, maxZoom: 13.5 }) // keep neighbors in view
            }
          },
        }}
        county={COUNTIES.find((c) => c.id === county)?.name || null}
        onPickPetition={(f) => {
          const [w, s, e, n] = turf.bbox(f)
          // leave room for the menu on the left and the parcel panel on the right
          const width = map.current?.getContainer().clientWidth || 0
          const padding = width >= 1100
            ? { top: 90, bottom: 60, left: 420, right: 440 }
            : { top: 80, bottom: 80, left: 40, right: 40 }
          map.current?.fitBounds([[w, s], [e, n]], { padding, maxZoom: 17 })
          // open the parcel at a point guaranteed to be inside the petition site
          // the rezoning outlook grades Charlotte requests; other counties just open the parcel
          setFromPetition(f.properties.county === 'Mecklenburg' ? { petition: f.properties.caseNumber, to: f.properties.toZone } : null)
          selectParcel(turf.pointOnFeature(f).geometry.coordinates)
        }}
      />

      {zoom < PARCEL_MIN_ZOOM && !selected && !loadingParcel && <div className="hint">Zoom in to see parcel lines. You can click a parcel at any zoom.</div>}
      {loadingParcel && !selected && <div className="hint">Loading parcel…</div>}
      {error && (
        <div className="toast" role="alert">
          {error}
          <button onClick={() => setError(null)} aria-label="Dismiss">×</button>
        </div>
      )}

      {/* site assembly bar */}
      {assembly.length > 0 && !assemblyOpen && (
        <div className="asm-bar">
          <span><strong>Site assembly</strong> · {assembly.length} parcel{assembly.length === 1 ? '' : 's'} · {assembly.reduce((t, p) => t + (p.properties.acres || 0), 0).toFixed(1)} ac</span>
          <button className="btn btn-primary" onClick={() => { setAssemblyOpen(true); setSelected(null) }}>Open</button>
          <button className="btn" onClick={() => setAssembly([])}>Clear</button>
        </div>
      )}
      {assemblyOpen && assembly.length > 0 ? (
        <AssemblyPanel
          parcels={assembly}
          onRemove={(id) => setAssembly((cur) => cur.filter((p) => p.properties.id !== id))}
          onClear={() => { setAssembly([]); setAssemblyOpen(false); editor.register(null); drawPlan(null) }}
          onClose={() => { setAssemblyOpen(false); editor.register(null); drawPlan(null) }}
          onPlan={drawPlan} editor={editor}
          openPlanId={pendingPlan && pendingPlan.parcelId === siteId(assembly) ? pendingPlan.id : null} onPlanOpened={() => setPendingPlan(null)}
        />
      ) : selected && (
        <ParcelPanel key={selected.properties.id} parcel={selected} fromPetition={fromPetition} isSaved={isSaved} onSave={toggleSave}
          layers={layers} onLayer={(k) => setLayers((l) => ({ ...l, [k]: !l[k] }))} onClose={() => { editor.register(null); closePanel() }} onPlan={drawPlan} editor={editor}
          openPlanId={pendingPlan && pendingPlan.parcelId === selected.properties.id ? pendingPlan.id : null} onPlanOpened={() => setPendingPlan(null)}
          inAssembly={assembly.some((p) => p.properties.id === selected.properties.id)} onAssemble={() => toggleAssembly(selected)} />
      )}
    </div>
  )
}
