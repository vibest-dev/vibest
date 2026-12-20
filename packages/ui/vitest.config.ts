import base from "@vibest/vitest/config"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

export default defineConfig({
  ...base,
  plugins: [react()],
  test: { ...base.test, environment: "happy-dom", include: ["packages/ui/test/**/*.test.{ts,tsx}"] },
})
