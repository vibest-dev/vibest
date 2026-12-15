import path from "node:path"
import url from "node:url"

import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { nitro } from "nitro/vite"
import { defineConfig } from "vite"

import { docs } from "./markdown.ts"

export default defineConfig({
  plugins: [
    docs(path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../../docs")),
    tanstackStart({ prerender: { enabled: true, crawlLinks: true } }),
    nitro({ preset: "vercel" }),
    react(),
  ],
})
