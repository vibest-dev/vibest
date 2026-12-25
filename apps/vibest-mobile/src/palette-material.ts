import type { TypeScale } from "./theme-types.ts"

export const type: TypeScale = {
  largeTitle: { fontSize: 28, lineHeight: 36, fontWeight: "500" },
  title: { fontSize: 22, lineHeight: 28, fontWeight: "500" },
  title3: { fontSize: 18, lineHeight: 24, fontWeight: "500" },
  headline: { fontSize: 16, lineHeight: 24, fontWeight: "500", letterSpacing: 0.1 },
  body: { fontSize: 16, lineHeight: 24, letterSpacing: 0.2 },
  callout: { fontSize: 16, lineHeight: 24, letterSpacing: 0.2 },
  subhead: { fontSize: 14, lineHeight: 20, letterSpacing: 0.2 },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: 0.2 },
  caption: { fontSize: 12, lineHeight: 16, letterSpacing: 0.4 },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: "monospace" },
}
