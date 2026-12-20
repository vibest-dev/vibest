import path from "node:path"

import base from "@vibest/vitest/config"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

export default defineConfig({
  ...base,
  plugins: [react()],
  resolve: {
    alias: {
      "react-native": "react-native-web",
      "expo-secure-store": path.join(import.meta.dirname, "test/secure-store.ts"),
      "expo-router": path.join(import.meta.dirname, "test/expo-router.tsx"),
      "@legendapp/list/react-native": path.join(import.meta.dirname, "test/legend-list.tsx"),
      "expo-symbols": path.join(import.meta.dirname, "test/native.tsx"),
      "expo-haptics": path.join(import.meta.dirname, "test/native.tsx"),
      "@expo/ui/swift-ui/modifiers": path.join(import.meta.dirname, "test/native.tsx"),
      "@expo/ui/swift-ui": path.join(import.meta.dirname, "test/native.tsx"),
    },
  },
  test: {
    ...base.test,
    environment: "happy-dom",
    include: ["apps/vibest-mobile/test/**/*.test.ts", "apps/vibest-mobile/test/**/*.test.tsx"],
  },
})
