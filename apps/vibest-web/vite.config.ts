import zlib from "node:zlib"

import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

const brotli = (): Plugin => ({
  name: "vibest-brotli",
  apply: "build",
  generateBundle(_, bundle) {
    for (const [name, file] of Object.entries(bundle)) {
      if (!/\.(js|css)$/.test(name)) continue

      const source = file.type === "chunk" ? file.code : file.source

      this.emitFile({ type: "asset", fileName: `${name}.br`, source: zlib.brotliCompressSync(source) })
    }
  },
})

export default defineConfig({
  base: "/",
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss(), brotli()],
  build: { target: "es2022" },
})
