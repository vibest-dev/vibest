import { assert, describe, it } from "@effect/vitest"
import { Effect, Path, Schema } from "effect"

import { Agent } from "../src/agent.ts"
import { Automation } from "../src/automation.ts"
import { Environment } from "../src/environment.ts"
import { Harness } from "../src/harness.ts"
import { ProjectId, SessionId } from "../src/id.ts"
import { Layout } from "../src/layout.ts"
import { Project } from "../src/project.ts"
import { Session } from "../src/session.ts"

const ENVIRONMENT = "b962988c-4340-4b58-b90a-e3052eceb1af"
const SESSION = "ses_0123456789abABCDEFGHIJ0123"
const PROJECT = "prj_0123456789abABCDEFGHIJ0123"

const hostile = ["..", ".", "", "ses_/..", "ses_x/../../a", "prj_/../x", "a%2Fb", "/etc", "a/b", `${SESSION}/..`]

describe("ids are the whole generated form", () => {
  it("a session id is bare; a reference pairs it with its exact environment id", () => {
    const decode = Schema.decodeUnknownSync(Session.Ref, { onExcessProperty: "error" })
    const ref = { environmentId: ENVIRONMENT, sessionId: SESSION }
    assert.deepStrictEqual(decode(ref), ref)

    for (const invalid of [
      SESSION,
      { sessionId: SESSION },
      { environmentId: ENVIRONMENT },
      { ...ref, environmentId: "host" },
      { ...ref, sessionId: "ses_abc" },
      { ...ref, name: "host" },
    ])
      assert.throws(() => decode(invalid))

    for (const id of [...hostile, "ses_%2F..", "ses_x", `m1/${SESSION}`]) assert.isFalse(Schema.is(SessionId)(id), id)
  })

  it("an environment id is a lowercase version 4 UUID", () => {
    assert.equal(Environment.Id.make(ENVIRONMENT), ENVIRONMENT)

    for (const invalid of [
      ENVIRONMENT.toUpperCase(),
      ENVIRONMENT.replace("-4b58", "-5b58"),
      ENVIRONMENT.replace("-b90a", "-790a"),
      "host",
      "local",
      "",
    ])
      assert.throws(() => Environment.Id.make(invalid))
  })

  it("a project id is a generated id", () => {
    assert.isTrue(Schema.is(ProjectId)(PROJECT))

    for (const id of ["prj_/../x", "prj_", `${PROJECT}/..`, "prj_%2F..", "/tmp"])
      assert.isFalse(Schema.is(ProjectId)(id), id)
  })

  it("an environment label is what environment add accepts, never . or ..", () => {
    assert.isTrue(Schema.is(Environment.Name)("rack-nerd_1.b"))

    for (const name of ["..", ".", "", "a/b", "/abs"]) assert.isFalse(Schema.is(Environment.Name)(name), name)
  })
})

describe("domain ids are the accepted forms", () => {
  it("a local selector may be a prefix; a session id must be complete", () => {
    assert.isTrue(Schema.is(Session.Selector)("ses_ab12"))
    assert.isFalse(Schema.is(Session.Id)("ses_ab12"))
    assert.isTrue(Schema.is(Session.Id)(SESSION))
    assert.isTrue(Schema.is(Session.Selector)(SESSION))
    assert.strictEqual(Project.Id.make(PROJECT), PROJECT)
    assert.strictEqual(Session.Id.make(SESSION), SESSION)
    assert.strictEqual(Environment.Name.make("rack-nerd_1.b"), "rack-nerd_1.b")
    assert.throws(() => Session.Id.make("ses_ab12"))
    assert.throws(() => Session.Id.make("ses_abc"))
    assert.throws(() => Session.Id.make(`m1/${SESSION}`))
    assert.throws(() => Project.Id.make("prj_"))
    assert.throws(() => Project.Id.make("prj_abc"))
    assert.throws(() => Environment.Name.make(".."))
  })

  it("an accepted agent name is the shared check, and a harness id is branded only by make", () => {
    assert.isTrue(Agent.isAcceptedName("general"))
    assert.isFalse(Agent.isAcceptedName("General"))
    assert.isFalse(Agent.isAcceptedName("a".repeat(33)))
    assert.strictEqual(Agent.Name.make("general"), "general")
    assert.strictEqual(Harness.Id.make("pi"), "pi")
  })

  it("a session reference is not assignable to a session id", () => {
    const id = (_value: Session.Id) => _value

    const reference = Session.Ref.make({
      environmentId: Environment.Id.make(ENVIRONMENT),
      sessionId: Session.Id.make(SESSION),
    })

    // @ts-expect-error Session.Ref is not Session.Id
    id(reference)
  })
})

describe("an automation's session target is a reference", () => {
  const decode = Schema.decodeUnknownSync(Automation.Target)

  it("a stored unique prefix still decodes, and a path never does", () => {
    const decoded = decode({ type: "send", sessionId: "ses_ab12" })

    assert.strictEqual(decoded.type, "send")
    assert.isTrue(decoded.type === "send" && decoded.sessionId === "ses_ab12")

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
