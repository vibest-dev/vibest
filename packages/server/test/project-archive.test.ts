import { assert, describe } from "@effect/vitest"
import { AutomationService } from "@vibest/core/automation/service"
import { ProjectArchive } from "@vibest/core/project/archive"
import { Layout } from "@vibest/schema/layout"
import { makeRepository } from "@vibest/testkit/fakes"
import { asCli, asEntry, client, failureTag, test } from "@vibest/testkit/rpc-helpers"
import { Effect, FileSystem } from "effect"

const openProject = (repo: string) =>
  Effect.gen(function* () {
    const cli = asCli(yield* client, repo)

    return { cli, ...(yield* cli["server.project"]["project.open"]({ payload: {} })) }
  })

const listed = (cli: Effect.Success<ReturnType<typeof openProject>>["cli"], archived: boolean) =>
  cli["server.project"]
    ["project.list"]({ query: { all: archived } })
    .pipe(Effect.map((rows) => rows.map((row) => [row.id, row.archivedAt === null])))

describe("project archive", () => {
  test(
    "archiving hides the project but keeps its folder; opening it again or unarchive brings it back",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* Layout
      const { cli, projectId, directory } = yield* openProject(yield* makeRepository)
      const folder = layout.project(projectId)
      yield* fs.makeDirectory(folder, { recursive: true })
      yield* fs.writeFileString(`${folder}/notes.md`, "kept\n")

      const archived = yield* cli["server.project"]["project.archive"]({ payload: { project: directory } })
      assert.deepStrictEqual(archived, {
        id: projectId,
        archivedSessions: [],
        keptWorktrees: [],
        pausedAutomations: [],
      })
      assert.deepStrictEqual(yield* listed(cli, false), [])
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])
      assert.strictEqual(yield* fs.readFileString(`${folder}/notes.md`), "kept\n")

      assert.strictEqual((yield* cli["server.project"]["project.open"]({ payload: {} })).projectId, projectId)
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      yield* cli["server.project"]["project.archive"]({ payload: { project: projectId.slice(0, 12) } })

      for (const project of ["", "prj_", "x"])
        assert.strictEqual(
          failureTag(yield* Effect.exit(cli["server.project"]["project.unarchive"]({ payload: { project } }))),
          "NoSuchProject",
        )

      const back = yield* cli["server.project"]["project.unarchive"]({ payload: { project: projectId } })
      assert.strictEqual(back.id, projectId)
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])
    }),
  )

  test(
    "a project with live sessions is refused without force; force archives them and pauses automations",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { cli, projectId, directory } = yield* openProject(repo)
      const entry = yield* asEntry(yield* client, repo)

      const automation = yield* entry["server.automation"]["automation.create"]({
        payload: {
          name: "a",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", code: "return 1;" },
        },
      })

      const refused = yield* Effect.exit(cli["server.project"]["project.archive"]({ payload: { project: directory } }))
      assert.strictEqual(failureTag(refused), "ProjectArchiveRefused")
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      const forced = yield* cli["server.project"]["project.archive"]({ payload: { project: directory, force: true } })
      assert.strictEqual(forced.archivedSessions.length, 1)
      assert.deepStrictEqual(forced.pausedAutomations, [automation.id])
      assert.strictEqual((yield* (yield* AutomationService.Service).get(automation.id)).status, "paused")
      assert.deepStrictEqual(yield* listed(cli, false), [])
    }),
  )

  test(
    "sweep archives a project whose directory is gone, unless it still has a live session",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const kept = yield* openProject(yield* makeRepository)
      const goneRepo = yield* makeRepository
      const gone = yield* openProject(goneRepo)
      const busyRepo = yield* makeRepository
      const busy = yield* openProject(busyRepo)
      yield* asEntry(yield* client, busyRepo)
      yield* fs.remove(goneRepo, { recursive: true })
      yield* fs.remove(busyRepo, { recursive: true })

      assert.deepStrictEqual(yield* (yield* ProjectArchive.Service).sweep(), [gone.projectId])
      assert.deepStrictEqual(yield* listed(kept.cli, false), [
        [kept.projectId, true],
        [busy.projectId, true],
      ])
    }),
  )
})
