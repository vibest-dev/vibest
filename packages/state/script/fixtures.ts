import fs from "node:fs"
import path from "node:path"

import { logic } from "./logic/index.ts"
import { computed, fixtures } from "./scenarios.ts"

export const FOLDER = path.join(import.meta.dirname, "../fixtures")

const encode = <T>(value: T): string => `${JSON.stringify(value, null, 2)}\n`

export const files = (): ReadonlyMap<string, string> =>
  new Map([
    ...Object.entries(fixtures()).map(([name, fixture]) => [`${name}.json`, encode(computed(fixture))] as const),
    ...Object.entries(logic()).map(([name, cases]) => [`logic/${name}.json`, encode(cases)] as const),
  ])

if (import.meta.main) {
  fs.mkdirSync(path.join(FOLDER, "logic"), { recursive: true })

  for (const [name, text] of files()) fs.writeFileSync(path.join(FOLDER, name), text)
}
