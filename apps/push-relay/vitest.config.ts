import base from "@vibest/vitest/config"
import { defineConfig } from "vitest/config"

export default defineConfig({
  ...base,
  test: { ...base.test, include: ["apps/push-relay/test/**/*.test.ts"] },
})
