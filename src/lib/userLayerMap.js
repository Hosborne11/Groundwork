// Draws Your Library layers on the map, beneath the site plan.
import { useEffect } from 'react'

export function useUserLayers(mapRef, ready, library) {
  const sig = library.map((l) => `${l.id}:${l.on ? 1 : 0}:${l.color}`).join('|')
  useEffect(() => {
    const m = mapRef.current
    if (!m || !ready) return
    const before = m.getLayer('siteplan-fill') ? 'siteplan-fill' : undefined
    const want = new Set(library.filter((l) => l.on).map((l) => l.id))
    // remove layers no longer shown
    for (const src of Object.keys(m.getStyle().sources).filter((k) => k.startsWith('user-'))) {
      if (want.has(src.slice(5))) continue
      for (const sfx of ['-pt', '-line', '-fill']) if (m.getLayer(src + sfx)) m.removeLayer(src + sfx)
      m.removeSource(src)
    }
    for (const l of library.filter((x) => x.on)) {
      const src = `user-${l.id}`
      if (!m.getSource(src)) {
        m.addSource(src, { type: 'geojson', data: l.data })
        m.addLayer({ id: `${src}-fill`, type: 'fill', source: src, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': l.color, 'fill-opacity': 0.2 } }, before)
        m.addLayer({ id: `${src}-line`, type: 'line', source: src, filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': l.color, 'line-width': 1.6 } }, before)
        m.addLayer({ id: `${src}-pt`, type: 'circle', source: src, filter: ['==', ['geometry-type'], 'Point'],
          paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 3, 15, 6], 'circle-color': l.color, 'circle-stroke-color': '#14191E', 'circle-stroke-width': 1.2 } }, before)
      } else {
        m.setPaintProperty(`${src}-fill`, 'fill-color', l.color)
        m.setPaintProperty(`${src}-line`, 'line-color', l.color)
        m.setPaintProperty(`${src}-pt`, 'circle-color', l.color)
      }
    }
  }, [mapRef, ready, sig]) // eslint-disable-line react-hooks/exhaustive-deps
}
