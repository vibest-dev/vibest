import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"

import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

const brotli = (): Plugin => ({
  name: "vibest-brotli",
  apply: "build",
  writeBundle(options, bundle) {
    for (const name of Object.keys(bundle)) {
      if (!/\.(js|css)$/.test(name)) continue

      const file = path.join(options.dir!, name)

      fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(fs.readFileSync(file)))
    }
  },
})

export default defineConfig({
  base: "/",
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss(), brotli()],
  build: { target: "es2022" },
})
