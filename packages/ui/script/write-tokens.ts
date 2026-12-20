import fs from "node:fs"
import path from "node:path"

import { render } from "./tokens.ts"

const UI = path.join(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(UI, file), "utf8")

fs.writeFileSync(
  path.join(UI, "tokens.json"),
  render({
    styles: read("src/styles.css"),
    theme: read("node_modules/tailwindcss/theme.css"),
    button: read("src/components/button.tsx"),
    input: read("src/components/input.tsx"),
  }),
)
