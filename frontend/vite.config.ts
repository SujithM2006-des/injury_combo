import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import prefixer from 'postcss-prefix-selector'

// RehabRep's stylesheets (src/rehab/*.css) were written for a whole page of their own. Every selector in
// them is put under .rehab-ui, so they style only the rehab screens and never the Tailwind match pages;
// :root / html / body become .rehab-ui itself.
const scopeRehabCss = prefixer({
  prefix: '.rehab-ui',
  includeFiles: [/[\/]src[\/]rehab[\/][^\/]+\.css$/],
  transform(prefix: string, selector: string, prefixed: string) {
    if (/^(:root|html|body)$/.test(selector)) return prefix
    if (/^(html|body)\s+/.test(selector)) return selector.replace(/^(html|body)\s+/, prefix + ' ')
    return prefixed
  },
})

export default defineConfig({
  plugins: [react(), tailwindcss()],
  css: { postcss: { plugins: [scopeRehabCss] } },
  // phones on the same Wi-Fi / hotspot can open the rehab exercise pages: npm run dev:phone
  // strictPort: the backend accepts logins only from port 5173, so stop with "port in use" rather than
  // quietly moving to 5174, where every request would be blocked by CORS
  server: { port: 5173, strictPort: true },
})
