import fs from "node:fs"
import path from "node:path"

import { expect, it } from "vitest"

import { render } from "../script/design.ts"

const ROOT = path.join(import.meta.dirname, "../../..")
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8")

it.each(render(read("DESIGN.md")))(
  "%s holds the values of DESIGN.md (pnpm --filter @vibest/ui design rewrites it)",
  (file, text) => {
    expect(read(file)).toBe(text)
  },
)
