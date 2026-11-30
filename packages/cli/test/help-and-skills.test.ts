import { assert, describe, it } from "@effect/vitest"
import { runVibest, tempDirectory } from "@vibest/testkit/fakes"
import { Effect, Path } from "effect"

import * as Platform from "#platform"

const TIMEOUT = 30_000

const vibest = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const home = yield* tempDirectory("vibest-help-")

    return yield* runVibest(home, { HOME: home, VIBEST_HOME: path.join(home, "vibest") }, args)
  })

describe("vibest --help", () => {
  it.effect(
    "groups the commands with one-line summaries, hides connect and herdr, and ends with paths and agent guidance",
    () =>
      Effect.gen(function* () {
        const r = yield* vibest(["--help"])
        assert.strictEqual(r.code, 0)

        for (const heading of [
          "Sessions:",
          "Project & Work:",
          "Integrations:",
          "Skills:",
          "Setup & Ops:",
          "PATHS",
          "FOR AI AGENTS",
        ])
          assert.include(r.stdout, heading)

        assert.match(r.stdout, /^ {2}run +Start a session on a task and print its id$/m)
        assert.include(r.stdout, "SKIP if the relevant vibest skill is already in your context")
        assert.include(r.stdout, "vibest skill get core")
        assert.notMatch(r.stdout, /^ {2}(connect|herdr)\b/m)
        assert.isBelow(r.stdout.split("\n").length, 90)
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )

  it.effect(
    "hidden commands keep their own help, and a subcommand page keeps its full description without the footer",
    () =>
      Effect.gen(function* () {
        const [connect, herdr, run] = yield* Effect.all([
          vibest(["connect", "--help"]),
          vibest(["herdr", "--help"]),
          vibest(["run", "--help"]),
        ])

        assert.deepStrictEqual([connect.code, herdr.code, run.code], [0, 0, 0])
        assert.include(connect.stdout, "vibest connect")
        assert.include(herdr.stdout, "vibest herdr")
        assert.include(run.stdout, "Do not tell the session to make its own worktree")
        assert.notInclude(run.stdout, "FOR AI AGENTS")
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )
})

describe("vibest skill without vibestd", () => {
  it.effect(
    "list and ls print every built-in skill as JSON",
    () =>
      Effect.gen(function* () {
        const [list, ls] = yield* Effect.all([vibest(["skill", "list"]), vibest(["skill", "ls"])])
        assert.strictEqual(list.code, 0)
        assert.strictEqual(ls.stdout, list.stdout)
        const skills = JSON.parse(list.stdout) as ReadonlyArray<{ name: string; description: string; refs: unknown }>
        assert.deepStrictEqual(
          skills.map((skill) => skill.name),
          ["core", "delegate", "mcp", "pipeline"],
        )

        for (const skill of skills) {
          assert.isNotEmpty(skill.description)
          assert.deepStrictEqual(skill.refs, [])
        }
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )

  it.effect(
    "get prints SKILL.md, and --full adds nothing for a skill with no references",
    () =>
      Effect.gen(function* () {
        const [core, full, delegate] = yield* Effect.all([
          vibest(["skill", "get", "core"]),
          vibest(["skill", "get", "core", "--full"]),
          vibest(["skill", "get", "delegate"]),
        ])

        assert.strictEqual(core.code, 0)
        assert.match(core.stdout, /^---\nname: core\n/)
        assert.strictEqual(full.stdout, core.stdout)
        assert.match(delegate.stdout, /^---\nname: delegate\n/)
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )

  it.effect(
    "an unknown skill, a path, or a missing reference fails with the names that exist",
    () =>
      Effect.gen(function* () {
        const [unknown, traversal, ref] = yield* Effect.all([
          vibest(["skill", "get", "nope"]),
          vibest(["skill", "get", "../core"]),
          vibest(["skill", "get", "core", "--ref", "missing"]),
        ])

        assert.deepStrictEqual([unknown.code, traversal.code, ref.code], [1, 1, 1])
        assert.match(
          unknown.stderr,
          /^UnknownSkill: no built-in skill "nope"; the skills are core, delegate, mcp, pipeline/,
        )
        assert.match(traversal.stderr, /^UnknownSkill: no built-in skill "\.\.\/core"/)
        assert.match(ref.stderr, /^UnknownSkill: the skill core has no reference "missing"; it has none/)
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )

  it.effect(
    "path prints the skills directory or one skill's directory",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path
        const [root, core] = yield* Effect.all([vibest(["skill", "path"]), vibest(["skill", "path", "core"])])
        assert.deepStrictEqual([root.code, core.code], [0, 0])
        assert.strictEqual(core.stdout.trim(), path.join(root.stdout.trim(), "core"))
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )
})
