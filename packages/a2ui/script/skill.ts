import fs from "node:fs"
import path from "node:path"

import { skill } from "../src/skill.ts"

const packageDir = path.dirname(import.meta.dirname)
const target = path.join(path.dirname(require.resolve("@vibest/skills/package.json")), "a2ui/SKILL.md")

fs.mkdirSync(path.dirname(target), { recursive: true })

fs.writeFileSync(target, skill(fs.readFileSync(path.join(packageDir, "cards/1-decision.a2ui"), "utf8")))
