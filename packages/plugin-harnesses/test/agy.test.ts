import { assert, describe, it } from "@effect/vitest"
import { textFiles } from "@vibest/core/fakes/files"

import { agy as agyWith } from "../src/agy.ts"

const agy = agyWith(textFiles(() => undefined, []))

describe("agy's setup registers vibest's plugin in agy's plugins.json", () => {
  const context = { userHome: "/h", pluginDir: "/h/.vibest/harness/plugins/agy" }
  const entry = { path: "/h/.vibest/harness/plugins/agy" }
  const setup = agy.setup!
  assert("edit" in setup)

  const after = (current: string | undefined) => {
    const edit = setup.edit(current, context)

    return edit !== undefined && "after" in edit ? JSON.parse(edit.after) : edit
  }

  it("targets ~/.gemini/config/plugins.json", () => {
    assert.strictEqual(setup.file(context), "/h/.gemini/config/plugins.json")
  })

  it("creates the file when it is missing", () => {
    assert.deepStrictEqual(after(undefined), { entries: [entry] })
  })

  it("keeps the user's other entries and keys", () => {
    const current = JSON.stringify({ inherits: [{ path: "/shared.json" }], entries: [{ path: "~/mine" }], other: 1 })
    assert.deepStrictEqual(after(current), {
      inherits: [{ path: "/shared.json" }],
      entries: [{ path: "~/mine" }, entry],
      other: 1,
    })
  })

  it("replaces the entry 0.0.13 added, in its place", () => {
    const current = JSON.stringify({ entries: [{ path: "/h/.vibest/harnesses/agy" }, { path: "~/mine" }] })
    assert.deepStrictEqual(after(current), { entries: [entry, { path: "~/mine" }] })
  })

  it("has nothing to do once the entry is there", () => {
    const done = setup.edit(undefined, context)
    assert.isUndefined(setup.edit(done !== undefined && "after" in done ? done.after : "", context))
  })

  it("refuses a file that is not a JSON object, or whose entries is not a list", () => {
    for (const current of ["{ not json", "[]", "", JSON.stringify({ entries: {} })])
      assert.property(setup.edit(current, context), "reason", current)
  })
})
