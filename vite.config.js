import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Same /gis/* paths are rewritten by vercel.json in production,
// so the app never calls county servers directly (avoids CORS issues).
const proxy = (target, from, to = '') => ({
  target,
  changeOrigin: true,
  secure: true,
  rewrite: (p) => p.replace(new RegExp('^' + from), to),
})

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/gis/cabarrus': proxy('https://location.cabarruscounty.us', '/gis/cabarrus', '/arcgisservices/rest/services'),
      '/gis/concord': proxy('https://services2.arcgis.com', '/gis/concord', '/0esqB0FgvL32hAbY/arcgis/rest/services'),
      '/gis/fema': proxy('https://hazards.fema.gov', '/gis/fema', '/arcgis/rest/services'),
      '/gis/clt': proxy('https://gis.charlottenc.gov', '/gis/clt', '/arcgis/rest/services'),
      '/gis/agolclt': proxy('https://services.arcgis.com', '/gis/agolclt', '/9Nl857LBlQVyzq54/arcgis/rest/services'),
      '/gis/tiger': proxy('https://tigerweb.geo.census.gov', '/gis/tiger', '/arcgis/rest/services/TIGERweb'),
      '/gis/yorksc': proxy('https://services1.arcgis.com', '/gis/yorksc', '/2AGLxyiJoNiVHKwq/arcgis/rest/services'),
      '/gis/union': proxy('https://gis.unioncountync.gov', '/gis/union', '/server/rest/services'),
      '/gis/iredell': proxy('https://maps.iredellcountync.gov', '/gis/iredell', '/server/rest/services'),
      '/gis/catawba': proxy('https://arcgis2.catawbacountync.gov', '/gis/catawba', '/arcgis/rest/services'),
      '/gis/lincoln': proxy('https://arcgisserver.lincolncountync.gov', '/gis/lincoln', '/arcgis/rest/services'),
      '/gis/sda': proxy('https://sdmdataaccess.sc.egov.usda.gov', '/gis/sda', '/Tabular/post.rest'),
    },
  },
})
