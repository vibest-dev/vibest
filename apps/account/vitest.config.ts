import base from "@vibest/vitest/config"
import { defineConfig } from "vitest/config"

export default defineConfig({
  ...base,
  test: { ...base.test, include: ["apps/account/test/**/*.test.ts"] },
})
