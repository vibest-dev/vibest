import fs from "node:fs"
import path from "node:path"

import { render } from "./design.ts"

const ROOT = path.join(import.meta.dirname, "../../..")

for (const [file, text] of render(fs.readFileSync(path.join(ROOT, "DESIGN.md"), "utf8"))) {
  fs.writeFileSync(path.join(ROOT, file), text)
}
