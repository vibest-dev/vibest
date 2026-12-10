import fs from "node:fs/promises"
import path from "node:path"

import type { Schema } from "effect"

const settings: Schema.JsonObject = { updateCheck: false }

export const writeConfig = (home: string, config: Schema.JsonObject = {}) =>
  fs.writeFile(path.join(home, "vibest.json"), JSON.stringify({ ...settings, ...config }, null, 2))

export const mergeConfig = async (home: string, config: Schema.JsonObject) => {
  const text = await fs.readFile(path.join(home, "vibest.json"), "utf8").catch(() => "{}")
  await writeConfig(home, { ...(JSON.parse(text) as Schema.JsonObject), ...config })
}
