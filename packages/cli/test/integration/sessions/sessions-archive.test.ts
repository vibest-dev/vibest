import { assert, describe } from "@effect/vitest"
import {
  idleSession,
  sessionWorktree,
  runInput,
  runWorking,
  sqlNotices,
  test,
} from "@vibest/cli/fakes/sessions-helpers"
import { exitedAt, terminalOf } from "@vibest/core/database/rows"
import { joinVirtual, settled, until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { Exits } from "@vibest/core/session/exits"
import { Screen, shownTail } from "@vibest/core/session/screen"
import { Spill } from "@vibest/core/spill"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Layer, Path } from "effect"

describe.concurrent("an exited session", () => {
  const exitedSession = Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const w = yield* idleSession(yield* makeRepository)
    yield* herdr.updateAgent(w.id, (a) => ({ ...a, alive: false }))
    yield* w.sessions.check(w.id)
    yield* until(w.sessionStore.getSession(w.id), (row) => (row ? exitedAt(row) : null) !== null)
    yield* settled

    return { ...w, herdr }
  })

  test(
    "its terminal closes when its harness exits, and it reports no terminal after",
    Effect.gen(function* () {
      const w = yield* exitedSession
      const target = w.row.process!.terminal!
      yield* until(w.herdr.callsTo("close"), (calls) => calls.some((c) => c.terminal === target["id"]))
      assert.isNull(terminalOf((yield* w.sessionStore.getSession(w.id))!))
    }),
  )

  test(
    "its exit notice shows the tail of its terminal",
    Effect.gen(function* () {
      const w = yield* runWorking(yield* makeRepository)
      const runtime = yield* (yield* Runtimes.Service).route(RUNTIME)
      const vault = "vault-value-7f3a9c2e5b1d"
      yield* (yield* Secret.Service).set({ name: "deploy-key", value: vault, description: undefined })
      const exits = yield* Exits.make.pipe(Effect.provide(Screen.layer.pipe(Layer.provide(Spill.layer))))
      const lines = Array.from({ length: 40 }, (_, i) => `line${i}`.padEnd(65_536, "x"))
      lines[20] = `token ${vault}`
      const screen = lines.join("\n")
      yield* exits.settle({ ...runtime, read: () => Effect.succeed(screen) }, w.id, w.row.process!.id)
      const [notice] = yield* sqlNotices(w.id)
      const saved = /the 40 lines read are saved to (\S+)\):\n\n/.exec(notice ?? "")?.[1]
      assert.isDefined(saved)
      assert.include(notice, `):\n\n${shownTail(screen)}`)
      assert.notInclude(notice, "x".repeat(201))
      const kept = yield* (yield* FileSystem.FileSystem).readFileString(saved!)
      assert.notInclude(kept, vault)
      assert.strictEqual(kept, screen.replace(vault, "<vibest-secret:deploy-key>"))
      assert.isTrue(saved!.startsWith((yield* Layout).scratchpadDir(w.row.projectId)))
    }),
  )
})

describe.concurrent("vibest archive", () => {
  test(
    "an idle archive leaves a session alone if it had more activity since the check",
    Effect.gen(function* () {
      const w = yield* idleSession(yield* makeRepository)
      const { activeAt } = yield* w.sessions.get(w.id)
      const refused = yield* Effect.flip(w.sessions.archive(w.id, { idleSinceAt: activeAt - 1 }))
      assert.strictEqual(refused._tag, "SessionBusy")
      assert.strictEqual((yield* w.sessions.get(w.id)).state, "open")
    }),
  )

  test(
    "removes its own session folder and nothing beside it",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const w = yield* idleSession(yield* makeRepository)
      const own = layout.sessionFolder(w.row.projectId, w.id)
      const sessionsFolder = path.dirname(own)
      const sibling = path.join(sessionsFolder, "ses_ffffffffffffSiblingSiblin")
      yield* fs.makeDirectory(path.join(own, "files"), { recursive: true })
      yield* fs.writeFileString(path.join(own, "files", "brief.md"), "brief")
      yield* fs.makeDirectory(sibling, { recursive: true })
      yield* fs.writeFileString(path.join(sibling, "keep.md"), "keep")
      yield* fs.writeFileString(path.join(sessionsFolder, "beside.md"), "keep")
      yield* w.sessions.archive(w.id)
      assert.isFalse(yield* fs.exists(own))
      assert.isTrue(yield* fs.exists(path.join(sibling, "keep.md")))
      assert.isTrue(yield* fs.exists(path.join(sessionsFolder, "beside.md")))
    }),
  )

  test(
    "run --worktree: --keep-worktree keeps the directory at that archive only; the last session's archive removes it",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const { sessionId: id } = yield* owner.sessions.run({ ...(yield* runInput(repo)), worktree: owner.id })
      yield* until(
        owner.sessionStore.getSession(id),
        (w) => !!w && ((w.process?.placedAt ?? null) !== null || exitedAt(w) !== null),
      )
      const worktree = yield* sessionWorktree(owner.id)
      assert.include(
        (yield* owner.sessions.archive(owner.id, { keepWorktree: true }))!.reasons.join("\n"),
        "--keep-worktree",
      )
      const out = (yield* joinVirtual(owner.sessions.archive(id)))!
      assert.strictEqual(out.worktree, "removed")
      assert.isFalse(yield* fs.exists(worktree))
    }),
  )
})
