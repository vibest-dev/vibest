import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { databaseWithBusAndSql, session } from "@vibest/core/fakes/db"
import { projectOf, tempDirectory } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Drain } from "@vibest/core/runtime/drain"
import { SessionLocks } from "@vibest/core/session/locks"
import { SessionStore } from "@vibest/core/session/store"
import { Turns } from "@vibest/core/session/turns"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { Effect, Layer, Schedule } from "effect"

const S = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")
const OTHER = SessionId.make("ses_aaaaaaaaaaaa0000000000000B")

const layer = Turns.layer.pipe(
  Layer.provide(SessionLocks.layer),
  Layer.provide(Drain.layer),
  Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
  Layer.provide(Layer.effect(Layout, Effect.flatMap(tempDirectory("vibest-home-"), Layout.make))),
  Layer.provideMerge(BunServices.layer),
)

const world = Effect.gen(function* () {
  const repo = yield* tempDirectory("vibest-turns-")

  const git = (...args: ReadonlyArray<string>) =>
    childProcess
      .execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo })
      .toString()
      .trimEnd()

  const at = (file: string) => path.join(repo, file)
  const put = (file: string, text: string) => fs.writeFileSync(at(file), text)
  const read = (file: string) => (fs.existsSync(at(file)) ? fs.readFileSync(at(file), "utf8") : undefined)

  put(".gitignore", "ignored.txt\n")
  put("a.txt", "one\n")
  put("ignored.txt", "kept\n")
  git("init", "--quiet", "--initial-branch=main")
  git("add", "--all")
  git("commit", "--quiet", "--message=first")

  const store = yield* SessionStore.Service
  const project = yield* projectOf(repo)
  yield* store.insertSession(session(S), project, { cwd: repo })

  const refs = Effect.sync(() => git("for-each-ref", "--format=%(refname)", "refs/vibest").split("\n"))

  const until = (holds: (found: ReadonlyArray<string>) => boolean) =>
    refs.pipe(
      Effect.filterOrFail(holds, () => "not saved yet"),
      Effect.retry(Schedule.max([Schedule.spaced("20 millis"), Schedule.recurs(500)])),
      Effect.orDie,
    )

  const turn = (work: () => void) =>
    Effect.gen(function* () {
      const { execution } = yield* store.startExecution(S, Date.now())

      const saved = (moment: string) =>
        until((found) => found.includes(`refs/vibest/turns/${S}/${execution}/${moment}`))

      yield* saved("before")
      work()
      yield* store.closeExecution(S, execution, "completed")
      yield* saved("after")

      return execution
    })

  return { repo, project, store, git, put, read, until, turn, remove: (file: string) => fs.rmSync(at(file)) }
})

const hosted = process.env.RUNNER_OS !== undefined

describe.skipIf(!hosted)("Turns against real Git, in a temporary folder on hosted checks", () => {
  it.live(
    "saves the files around each turn, reads the diff of one, goes back only over the turns' own changes, and forgets them at archive",
    () =>
      Effect.gen(function* () {
        const w = yield* world
        const turns = yield* Turns.Service

        const first = yield* w.turn(() => {
          w.put("a.txt", "two\n")
          w.put("new.txt", "hi\n")
        })

        assert.strictEqual(w.git("status", "--porcelain"), " M a.txt\n?? new.txt")
        assert.strictEqual(w.git("log", "--all", "--format=%s"), "first")

        assert.deepStrictEqual(
          (yield* turns.diff(S, first)).map(({ file, status, additions, deletions }) => [
            file,
            status,
            additions,
            deletions,
          ]),
          [
            ["a.txt", "modified", 1, 1],
            ["new.txt", "added", 1, 0],
          ],
        )

        const second = yield* w.turn(() => {
          w.put("a.txt", "three\n")
          w.remove("new.txt")
          w.git("commit", "--quiet", "--all", "--message=second")
        })

        assert.deepStrictEqual(
          (yield* turns.list(S, { limit: 10 })).data.map(({ executionId, changes }) => [executionId, changes]),
          [
            [second, { fileCount: 2, additions: 1, deletions: 2 }],
            [first, { fileCount: 2, additions: 2, deletions: 1 }],
          ],
        )

        w.put("mine.txt", "a person's\n")
        w.put("ignored.txt", "changed\n")
        const refused = yield* Effect.flip(turns.restore(S, first, false))
        assert.strictEqual(refused._tag, "TurnRestoreRefused")
        assert.deepStrictEqual("files" in refused && refused.files, ["mine.txt"])
        assert.strictEqual(w.read("mine.txt"), "a person's\n")
        assert.strictEqual(w.read("a.txt"), "three\n")

        const restored = yield* turns.restore(S, first, true)
        assert.deepStrictEqual(restored.files, ["a.txt", "mine.txt"])
        assert.strictEqual(w.read("a.txt"), "one\n")
        assert.isUndefined(w.read("mine.txt"))
        assert.strictEqual(w.read("ignored.txt"), "changed\n")
        assert.strictEqual(w.git("log", "--format=%s"), "second\nfirst")

        yield* turns.restore(S, second, false)
        assert.strictEqual(w.read("a.txt"), "two\n")
        assert.strictEqual(w.read("new.txt"), "hi\n")

        yield* w.store.insertSession(session(OTHER), w.project, { cwd: w.repo })
        yield* w.store.startExecution(OTHER, Date.now())
        const shared = yield* Effect.flip(turns.restore(S, first, true))
        assert.deepStrictEqual("sessionIds" in shared && shared.sessionIds, [OTHER])

        yield* w.store.archive(S)
        yield* w.until((found) => !found.some((ref) => ref.includes(S)))
        assert.strictEqual((yield* Effect.flip(turns.diff(S, first)))._tag, "TurnUnavailable")
      }).pipe(Effect.provide(layer), Effect.scoped),
    60_000,
  )
})
