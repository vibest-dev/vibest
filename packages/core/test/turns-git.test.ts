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
import type { Turn } from "@vibest/schema/turn"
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

  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true })
    fs.writeFileSync(at(file), text)
  }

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

  const remove = (file: string) => fs.rmSync(at(file), { recursive: true })
  const link = (file: string, to: string) => fs.symlinkSync(to, at(file))
  const exists = (file: string) => fs.existsSync(at(file))

  return { repo, project, store, git, put, read, until, turn, remove, link, exists }
})

const names = ({ files }: Turn.Restore) => files.map(({ file }) => file)

const outside = ({ files }: Turn.Restore) => files.flatMap(({ file, outside }) => (outside ? [file] : []))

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
        const asked = yield* turns.restore(S, first, false)
        assert.deepStrictEqual(asked, {
          sessionId: S,
          executionId: first,
          files: [
            { file: "a.txt", status: "modified", outside: false },
            { file: "mine.txt", status: "deleted", outside: true },
          ],
          older: [],
          undo: null,
        })
        assert.strictEqual(w.read("mine.txt"), "a person's\n")
        assert.strictEqual(w.read("a.txt"), "three\n")

        const restored = yield* turns.restore(S, first, true)
        assert.deepStrictEqual(restored, { ...asked, undo: `vibest turn restore ${S}` })
        assert.strictEqual(w.read("a.txt"), "one\n")
        assert.isUndefined(w.read("mine.txt"))
        assert.strictEqual(w.read("ignored.txt"), "changed\n")
        assert.strictEqual(w.git("log", "--format=%s"), "second\nfirst")

        yield* turns.restore(S, second, true)
        assert.strictEqual(w.read("a.txt"), "two\n")
        assert.strictEqual(w.read("new.txt"), "hi\n")

        const returned = yield* turns.restore(S, null, true)
        assert.deepStrictEqual(names(returned), ["a.txt", "mine.txt", "new.txt"])
        assert.isNull(returned.undo)
        assert.strictEqual(w.read("a.txt"), "three\n")
        assert.strictEqual(w.read("mine.txt"), "a person's\n")
        assert.isUndefined(w.read("new.txt"))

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

  it.live(
    "keeps a file that only the .gitignore of now ignores, names one it writes over, and brings both back",
    () =>
      Effect.gen(function* () {
        const w = yield* world
        const turns = yield* Turns.Service
        w.put("local.txt", "first\n")

        const turn = yield* w.turn(() => {
          w.put(".gitignore", "ignored.txt\n.env\nlocal.txt\n")
          w.put("made/file.txt", "hi\n")
          w.remove("local.txt")
        })

        w.put(".env", "KEY=1\n")
        w.put("local.txt", "a person's\n")

        assert.deepStrictEqual(outside(yield* turns.restore(S, turn, false)), ["local.txt"])
        assert.strictEqual(w.read("local.txt"), "a person's\n")

        const files = [".gitignore", "local.txt", "made/file.txt"]
        const restored = yield* turns.restore(S, turn, true)
        assert.deepStrictEqual(names(restored), files)
        assert.strictEqual(restored.undo, `vibest turn restore ${S}`)
        assert.strictEqual(w.read(".gitignore"), "ignored.txt\n")
        assert.strictEqual(w.read("local.txt"), "first\n")
        assert.isFalse(w.exists("made"))
        assert.strictEqual(w.read(".env"), "KEY=1\n")

        const returned = yield* turns.restore(S, null, true)
        assert.deepStrictEqual(names(returned), files)
        assert.strictEqual(w.read("local.txt"), "a person's\n")
        assert.strictEqual(w.read("made/file.txt"), "hi\n")
        assert.strictEqual(w.read(".env"), "KEY=1\n")
        assert.strictEqual(w.read("ignored.txt"), "kept\n")

        assert.strictEqual((yield* Effect.flip(turns.restore(S, null, true)))._tag, "TurnUnavailable")
        assert.deepStrictEqual(outside(yield* turns.restore(S, turn, false)), ["local.txt"])
      }).pipe(Effect.provide(layer), Effect.scoped),
    60_000,
  )

  it.live("does not write a file whose local edits Git was told not to look at", () =>
    Effect.gen(function* () {
      const w = yield* world
      const turns = yield* Turns.Service
      w.put("config.txt", "committed\n")
      w.put("local.json", "committed\n")
      w.git("add", "--all")
      w.git("commit", "--quiet", "--message=second")
      w.git("update-index", "--assume-unchanged", "config.txt")
      w.git("update-index", "--skip-worktree", "local.json")
      w.put("config.txt", "a person's\n")
      w.put("local.json", "a person's\n")

      const turn = yield* w.turn(() => w.put("a.txt", "two\n"))
      const restored = yield* turns.restore(S, turn, true)
      assert.deepStrictEqual(names(restored), ["a.txt"])
      assert.strictEqual(w.read("a.txt"), "one\n")
      assert.strictEqual(w.read("config.txt"), "a person's\n")
      assert.strictEqual(w.read("local.json"), "a person's\n")
    }).pipe(Effect.provide(layer), Effect.scoped),
  )

  it.live("leaves a folder with ignored files where a link was, and names every file it removes for another", () =>
    Effect.gen(function* () {
      const w = yield* world
      const turns = yield* Turns.Service
      w.link("data", "elsewhere")
      w.link("lib", "elsewhere")
      w.put("logs/old.txt", "old\n")
      w.put("plan", "a file\n")

      const turn = yield* w.turn(() => {
        w.put(".gitignore", "ignored.txt\n/data/\n/logs\n")
        w.remove("data")
        w.put("data/cache.db", "ignored\n")
        w.remove("logs")
        w.put("logs", "ignored\n")
        w.remove("plan")
        w.put("plan/a.md", "saved\n")
        w.remove("lib")
        w.git("init", "--quiet", "lib")
        w.put("lib/a.txt", "cloned\n")
        w.git("-C", "lib", "add", "--all")
        w.git("-C", "lib", "commit", "--quiet", "--message=cloned")
        w.put("lib/a.txt", "edited\n")
      })

      const asked = yield* turns.restore(S, turn, false)
      const restored = yield* turns.restore(S, turn, true)
      assert.strictEqual(w.read("lib/a.txt"), "edited\n")
      assert.strictEqual(w.git("-C", "lib", "log", "--format=%s"), "cloned")
      assert.deepStrictEqual(names(restored), [".gitignore", "plan", "plan/a.md"])
      assert.deepStrictEqual(asked.files, restored.files)
      assert.strictEqual(w.read("data/cache.db"), "ignored\n")
      assert.strictEqual(w.read("logs"), "ignored\n")
      assert.strictEqual(w.read("plan"), "a file\n")
    }).pipe(Effect.provide(layer), Effect.scoped),
  )

  it.live("keeps the files from before an earlier going back when it goes back again", () =>
    Effect.gen(function* () {
      const w = yield* world
      const turns = yield* Turns.Service
      const first = yield* w.turn(() => w.put("a.txt", "two\n"))
      const second = yield* w.turn(() => w.put("a.txt", "three\n"))
      w.put("notes.md", "a person's\n")
      yield* turns.restore(S, second, true)
      assert.isUndefined(w.read("notes.md"))
      w.put("later.txt", "later\n")
      const asked = yield* turns.restore(S, first, false)
      assert.deepStrictEqual(outside(asked), ["later.txt"])
      assert.deepStrictEqual(asked.older, ["notes.md"])
      yield* turns.restore(S, first, true)

      const kept = w
        .git("for-each-ref", "--format=%(refname)", "refs/vibest")
        .split("\n")
        .filter((ref) => w.git("ls-tree", "--name-only", ref).split("\n").includes("notes.md"))

      assert.lengthOf(kept, 1)
      assert.strictEqual(w.git("show", `${kept[0]}:notes.md`), "a person's")
      yield* turns.restore(S, null, true)
      assert.strictEqual(w.read("later.txt"), "later\n")
    }).pipe(Effect.provide(layer), Effect.scoped),
  )
})
