import path from "node:path"
import url from "node:url"

import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

import { docs } from "./markdown.ts"
import { origin } from "./src/site.ts"

export default defineConfig({
  plugins: [
    docs(path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../../docs")),
    tanstackStart({
      prerender: {
        enabled: true,
        crawlLinks: true,
        onSuccess: ({ page }) => (page.path.includes("#") ? { sitemap: { exclude: true } } : undefined),
      },
      sitemap: { host: origin },
      pages: [{ path: "/404", prerender: { outputPath: "/404.html" }, sitemap: { exclude: true } }],
    }),
    react(),
  ],
})
