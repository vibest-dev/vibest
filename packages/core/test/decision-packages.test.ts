import fs from "node:fs"

import { assert, it } from "@effect/vitest"
import { DecisionPackages } from "@vibest/core/provider/decision-packages"
import { Schema } from "effect"

const Manifest = Schema.fromJsonString(Schema.Struct({ exports: Schema.Record(Schema.String, Schema.Unknown) }))

it("loads every decision provider the installed @opencode/ai exports", () => {
  const manifest = Schema.decodeUnknownSync(Manifest)(
    fs.readFileSync(new URL("../node_modules/@opencode/ai/package.json", import.meta.url), "utf8"),
  )

  const offered = Object.keys(manifest.exports)
    .filter((entry) => /^\.\/providers\/.+\/decisions$/.test(entry))
    .map((entry) => entry.replace(".", "@opencode/ai"))

  assert.deepStrictEqual([...DecisionPackages.loaders.keys()].toSorted(), offered.toSorted())
})
