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
      "../modules/vibest-iroh/index.ts": path.join(import.meta.dirname, "test/iroh.ts"),
      "../modules/vibest-push/index.ts": path.join(import.meta.dirname, "test/push-native.ts"),
      "../../modules/vibest-push/index.ts": path.join(import.meta.dirname, "test/push-native.ts"),
      "expo-secure-store": path.join(import.meta.dirname, "test/secure-store.ts"),
      "expo-camera": path.join(import.meta.dirname, "test/camera.tsx"),
      "expo-constants": path.join(import.meta.dirname, "test/constants.ts"),
      "expo-notifications": path.join(import.meta.dirname, "test/expo-notifications.ts"),
      "expo-router/react-navigation": path.join(import.meta.dirname, "test/expo-router.tsx"),
      "expo-router": path.join(import.meta.dirname, "test/expo-router.tsx"),
      "@legendapp/list/react-native": path.join(import.meta.dirname, "test/legend-list.tsx"),
      "@legendapp/list/keyboard": path.join(import.meta.dirname, "test/legend-list.tsx"),
      "expo-clipboard": path.join(import.meta.dirname, "test/native.tsx"),
      "expo-document-picker": path.join(import.meta.dirname, "test/picked.ts"),
      "expo-file-system": path.join(import.meta.dirname, "test/picked.ts"),
      "expo-glass-effect": path.join(import.meta.dirname, "test/native.tsx"),
      "expo-image": path.join(import.meta.dirname, "test/native.tsx"),
      "expo-image-picker": path.join(import.meta.dirname, "test/picked.ts"),
      "react-native-gesture-handler": path.join(import.meta.dirname, "test/native.tsx"),
      "expo-symbols": path.join(import.meta.dirname, "test/native.tsx"),
      "expo-haptics": path.join(import.meta.dirname, "test/native.tsx"),
      "react-native-safe-area-context": path.join(import.meta.dirname, "test/native.tsx"),
      "react-native-keyboard-controller": path.join(import.meta.dirname, "test/native.tsx"),
      "react-native-svg": path.join(import.meta.dirname, "test/native.tsx"),
      "react-native-reanimated": path.join(import.meta.dirname, "test/reanimated.tsx"),
      "@expo/ui/community/bottom-sheet": path.join(import.meta.dirname, "test/bottom-sheet.tsx"),
    },
  },
  test: {
    ...base.test,
    environment: "happy-dom",
    include: ["apps/vibest-mobile/test/**/*.test.ts", "apps/vibest-mobile/test/**/*.test.tsx"],
  },
})
