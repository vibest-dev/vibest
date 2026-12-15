import path from "node:path"
import url from "node:url"

import { cloudflare } from "@cloudflare/vite-plugin"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

import { docs } from "./markdown.ts"

export default defineConfig({
  plugins: [
    docs(path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../../docs")),
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tanstackStart({ prerender: { enabled: true, crawlLinks: true, autoSubfolderIndex: false } }),
    react(),
  ],
})
