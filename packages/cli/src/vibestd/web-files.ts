import fs from "node:fs"
import path from "node:path"

export const webFiles = (): Readonly<Record<string, string>> => {
  const dist = path.resolve(import.meta.dirname, "../../../../apps/vibest-web/dist")

  if (!fs.existsSync(path.join(dist, "index.html"))) {
    process.stderr.write(`vibestd: the web UI is not built in ${dist}; run pnpm --filter @vibest/web build\n`)

    return {}
  }

  return Object.fromEntries(
    fs
      .readdirSync(dist, { recursive: true, encoding: "utf8" })
      .filter((rel) => fs.statSync(path.join(dist, rel)).isFile())
      .map((rel) => [rel.split(path.sep).join("/"), path.join(dist, rel)]),
  )
}
