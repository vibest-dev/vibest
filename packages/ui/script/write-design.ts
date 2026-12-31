import fs from "node:fs"
import path from "node:path"

import { fetchMissingHugeicons, render, renderIcons } from "./design.ts"

const ROOT = path.join(import.meta.dirname, "../../..")

await fetchMissingHugeicons(ROOT)

for (const [file, text] of [...render(fs.readFileSync(path.join(ROOT, "DESIGN.md"), "utf8")), ...renderIcons(ROOT)]) {
  fs.writeFileSync(path.join(ROOT, file), text)
}
