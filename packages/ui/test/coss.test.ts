import fs from "node:fs"
import path from "node:path"

import { expect, it } from "vitest"

import { compare, cossValues, takeOver } from "../script/coss.ts"

const TAILWIND = fs.readFileSync(path.join(import.meta.dirname, "../node_modules/tailwindcss/theme.css"), "utf8")

const globals = (radius: string, root: string, dark: string) => `@theme inline {
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
}

:root {
  --radius: ${radius};
  --background: var(--color-white);
${root}
}

.dark {
  --background: color-mix(
    in srgb,
    var(--color-neutral-950) 96%,
    var(--color-white)
  );
${dark}
}
`

const button = (size: string) => `export const buttonVariants = cva("rounded-lg text-base sm:text-sm", {
    variants: {
      size: {
        default: "h-9 px-[calc(--spacing(3)-1px)] sm:h-8",
        xs: "h-7 rounded-md ${size}",
`

const values = (styles: string, component: string) =>
  cossValues((file) => (file.endsWith("globals.css") ? styles : file.endsWith("button.tsx") ? component : ""), TAILWIND)

const WAS = values(
  globals(
    "0.625rem",
    "  --accent: --alpha(var(--color-black) / 4%);\n  --ring: var(--color-neutral-400);\n  --info: oklch(62.3% 0.214 259.815);",
    "  --accent: --alpha(var(--color-white) / 4%);",
  ),
  button("sm:h-6"),
)

const NOW = values(
  globals(
    "0.75rem",
    "  --accent: --alpha(var(--color-black) / 6%);\n  --ring: var(--color-neutral-500);\n  --brand: var(--color-red-500);",
    "  --accent: --alpha(var(--color-white) / 4%);",
  ),
  button("sm:h-6.5"),
)

const DESIGN = `---
coss: old
colors:
  light:
    accent: "#0000000a" # follows
    ring: "#8f8f8f" # differs: it needs 3:1
    canvas: "#fafafa" # ours
  dark:
    background: "#141414" # follows
rounded:
  md: 8px # follows
  lg: 10px # follows
components:
  button-xs:
    height: 24px # follows
    rounded: "{rounded.md}" # follows
---

# Design
`

it("the values of coss ui are ours when nothing changed there", () => {
  expect(compare(DESIGN, WAS, WAS)).toEqual({ changed: [], differing: [], added: [], removed: [] })
})

it("a newer coss ui gives what changed, what differs on purpose, and the names that came and went", () => {
  const { changed, differing, added, removed } = compare(DESIGN, WAS, NOW)

  expect(changed.map(({ token, was, now }) => [token.name, was, now])).toEqual([
    ["colors.light.accent", "#0000000a", "#0000000f"],
    ["rounded.md", "8px", "10px"],
    ["rounded.lg", "10px", "12px"],
    ["components.button-xs.height", "24px", "26px"],
  ])

  expect(differing.map(({ token, was, now }) => [token.name, was, now])).toEqual([
    ["colors.light.ring", "#a1a1a1", "#737373"],
  ])

  expect([added, removed]).toEqual([["brand"], ["info"]])
})

it("taking over writes the followed values and the new revision, and nothing else", () => {
  expect(takeOver(DESIGN, compare(DESIGN, WAS, NOW), "new")).toBe(
    DESIGN.replace("coss: old", "coss: new")
      .replace("#0000000a", "#0000000f")
      .replace("lg: 10px", "lg: 12px")
      .replace("md: 8px", "md: 10px")
      .replace("24px", "26px"),
  )
})
