import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { checkToolCalls } from "@vibest/codemode/check"
import { VibestApiTools } from "@vibest/server/codemode/vibest-api-tools"

const ROOT = path.resolve(import.meta.dirname, "../../..")

const SOURCES = [
  path.dirname(require.resolve("@vibest/skills/package.json")),
  path.join(path.dirname(require.resolve("@vibest/docs/package.json")), "features"),
]

const markdownFiles = (dir: string): ReadonlyArray<string> =>
  fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".md"))
    .map((file) => path.join(dir, file))

const examples = (text: string): ReadonlyArray<string> => [
  ...[...text.matchAll(/```(?:js|javascript|ts|typescript)\n([\s\S]*?)```/g)].flatMap((match) =>
    match[1]!.includes("tools.vibest.") ? [match[1]!] : [],
  ),
  ...[...text.matchAll(/`(tools\.vibest\.\w+\([^`]*\))`/g)].map((match) => match[1]!),
]

describe("CodeMode examples", () => {
  it("every tools.vibest call written in skills and docs names a tool CodeMode declares, with its arguments", () => {
    const tools = VibestApiTools.declaredTools(VibestApiTools.ALLOWED_VIBEST_OPERATIONS)

    const found = SOURCES.flatMap(markdownFiles).flatMap((file) =>
      examples(fs.readFileSync(file, "utf8")).map((code) => ({ file: path.relative(ROOT, file), code })),
    )

    const problems = found.flatMap(({ file, code }) =>
      checkToolCalls(code, tools, ["vibest"]).map((problem) => `${file}: ${code}: ${problem}`),
    )

    assert.isAbove(found.length, 3)
    assert.deepStrictEqual(problems, [])
  })
})
