import "@fontsource-variable/archivo/wdth.css"
import "@fontsource-variable/geist"
import "@fontsource-variable/geist-mono"
import type { Theme } from "vitepress"
import DefaultTheme from "vitepress/theme-without-fonts"

import Landing from "./landing/Landing.vue"

import "./tokens.css"

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("landing", Landing)
  },
} satisfies Theme
