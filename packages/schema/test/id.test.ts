import { assert, describe, it } from "@effect/vitest"
import { Effect, Path, Schema } from "effect"

import { Automation } from "../src/automation.ts"
import { MachineName, ProjectId, SessionId } from "../src/id.ts"
import { Layout } from "../src/layout.ts"

const SESSION = "ses_0123456789abABCDEFGHIJ0123"
const PROJECT = "prj_0123456789abABCDEFGHIJ0123"

const hostile = ["..", ".", "", "ses_/..", "ses_x/../../a", "prj_/../x", "a%2Fb", "/etc", "a/b", `${SESSION}/..`]

describe("ids are the whole generated form", () => {
  it("a session id is a generated id, with an optional valid machine name before it", () => {
    assert.isTrue(Schema.is(SessionId)(SESSION))
    assert.isTrue(Schema.is(SessionId)(`m1/${SESSION}`))

    for (const id of [
      "ses_/..",
      "ses_x/../../a",
      `../${SESSION}`,
      `./${SESSION}`,
      `/${SESSION}`,
      `${SESSION}/..`,
      "ses_%2F..",
      "ses_x",
      "",
    ])
      assert.isFalse(Schema.is(SessionId)(id), id)
  })

  it("a project id is a generated id", () => {
    assert.isTrue(Schema.is(ProjectId)(PROJECT))

    for (const id of ["prj_/../x", "prj_", `${PROJECT}/..`, "prj_%2F..", "/tmp"])
      assert.isFalse(Schema.is(ProjectId)(id), id)
  })

  it("a machine name is what machine add accepts, never . or ..", () => {
    assert.isTrue(Schema.is(MachineName)("rack-nerd_1.b"))

    for (const name of ["..", ".", "", "a/b", "/abs"]) assert.isFalse(Schema.is(MachineName)(name), name)
  })
})

describe("an automation's session target is a reference", () => {
  const decode = Schema.decodeUnknownSync(Automation.Target)

  it("a stored unique prefix still decodes, and a path never does", () => {
    assert.deepStrictEqual(decode({ type: "send", sessionId: "ses_ab12" }), { type: "send", sessionId: "ses_ab12" })

    for (const sessionId of ["ses_/..", "../ses_ab12", "ses_ab/../x"])
      assert.throws(() => decode({ type: "send", sessionId }))
  })

  it("a code file is one name inside the codemode folder, never a path", () => {
    const code = Schema.decodeUnknownSync(Automation.Action)

    assert.deepStrictEqual(code({ type: "code", codeFile: "gate.js" }), { type: "code", codeFile: "gate.js" })

    for (const codeFile of ["../gate.js", "a/gate.js", "..", ".", ""])
      assert.throws(() => code({ type: "code", codeFile }))
  })
})

describe("Layout builds paths strictly inside its roots", () => {
  const layout = Layout.make("/home/u/.vibest", "/tmp/scratch").pipe(Effect.provide(Path.layer))

  it.effect("a hostile id or name dies instead of naming a path outside", () =>
    Effect.gen(function* () {
      const l = yield* layout

      const builds: ReadonlyArray<(s: string) => string> = [
        (s) => l.project(s),
        (s) => l.artifacts(s),
        (s) => l.scratchpadDir(s),
        (s) => l.sessionFolder(PROJECT, s),
        (s) => l.sessionFolder(s, SESSION),
        (s) => l.allocationWorktree(s, "ab12"),
        (s) => l.allocationWorktree("repo", s),
      ]

      for (const build of builds)
        for (const segment of hostile.filter((s) => s.includes("/") || s === "" || s === "." || s === ".."))
          assert.throws(() => build(segment), /not one path segment/, segment)

      assert.strictEqual(l.sessionFolder(PROJECT, SESSION), `/home/u/.vibest/projects/${PROJECT}/sessions/${SESSION}`)
      assert.strictEqual(l.scratchpadDir(PROJECT), `/tmp/scratch/${PROJECT}/scratchpad`)
    }),
  )
})
