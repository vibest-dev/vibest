import fs from "node:fs"
import path from "node:path"

import { expect, it } from "vitest"

import { render } from "../script/tokens.ts"

const UI = path.join(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(UI, file), "utf8")

it("tokens.json holds what styles.css resolves to (pnpm --filter @vibest/ui tokens rewrites it)", () => {
  expect(read("tokens.json")).toBe(
    render({
      styles: read("src/styles.css"),
      theme: read("node_modules/tailwindcss/theme.css"),
      button: read("src/components/button.tsx"),
      input: read("src/components/input.tsx"),
    }),
  )
})
