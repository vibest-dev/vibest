import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { open } from "@vibest/core/database/migration"
import { inspectSchema, PROJECT_ID_MIGRATION_ID } from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { Attention } from "@vibest/schema/attention"
import { Issue } from "@vibest/schema/issue"
import { Layout } from "@vibest/schema/layout"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { tempDirectory } from "@vibest/testkit/fakes"
import { Effect, FileSystem, Layer, Path } from "effect"
import { SqlClient } from "effect/sql"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const UUID_PROJECT = "0b3f6a6e-8a52-4c1d-9b1e-2f6c1a7d9e10"
const SHA_PROJECT = "3f786850e387550fdab836ed7e6dc881de23001b"
const LEAD = "ses_fffffffffff0AAAAAAAAAAAAAA"
const WORKER = "ses_fffffffffff1BBBBBBBBBBBBBB"
const ISSUE = Issue.ID.make("iss_000000000001CCCCCCCCCCCCCC")
const ATTENTION = Attention.ID.make("att_000000000001DDDDDDDDDDDDDD")
const AUTOMATION = "aut_000000000001EEEEEEEEEEEEEE"
const PROJECT_ID = /^prj_[0-9a-f]{12}[0-9A-Za-z]{14}$/
const FOLDER_FILES = ["preferences.md", "notes.md", "memory/a.md", "artifacts/b.md"]

const seedOldLog = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const bus = yield* Bus.Service
  yield* open()
  yield* sql`DELETE FROM migration WHERE id = ${PROJECT_ID_MIGRATION_ID}`
  const actor = { type: "user" } as const

  yield* bus.transaction(
    Effect.gen(function* () {
      yield* bus.publish(
        ProjectEvent.Created,
        { projectId: UUID_PROJECT, directory: "/p", repositories: [] },
        { at: 1000 },
      )
      yield* bus.publish(
        ProjectEvent.Created,
        { projectId: SHA_PROJECT, directory: "/q", repositories: [] },
        { at: 2000 },
      )
      yield* bus.publish(
        SessionEvent.Created,
        {
          sessionId: LEAD,
          projectId: UUID_PROJECT,
          agent: "lead",
          title: "lead",
          directory: "/p",
          harness: "claude",
          runtime: "herdr",
        },
        { at: 2100 },
      )
      yield* bus.publish(
        SessionEvent.Created,
        {
          sessionId: WORKER,
          projectId: SHA_PROJECT,
          agent: "general",
          title: "worker",
          directory: "/q",
          harness: "claude",
          runtime: "herdr",
          parentSessionId: LEAD,
        },
        { at: 2200 },
      )
      yield* bus.publish(
        SessionEvent.InboxEnqueued,
        {
          sessionId: WORKER,
          messageId: 1,
          sender: { type: "session", sessionId: LEAD, agent: "lead" },
          delivery: "queue",
          text: `read ~/.vibest/projects/${UUID_PROJECT}/notes.md, not ${SHA_PROJECT}0`,
        },
        { at: 2300 },
      )
      yield* bus.publish(
        ProjectEvent.IssueCreated,
        {
          projectId: UUID_PROJECT,
          issueId: ISSUE,
          number: 1,
          title: "ship",
          status: "todo",
          sessions: [LEAD],
          artifacts: [],
          actor,
        },
        { at: 2400 },
      )
      yield* bus.publish(
        ProjectEvent.AttentionOpened,
        { projectId: SHA_PROJECT, attentionId: ATTENTION, sessionId: WORKER, summary: "look", actor },
        { at: 2500 },
      )
    }),
  )
  yield* sql`INSERT INTO automation (id, project_id, actor_type, actor_session_id, name, trigger, time_zone, action, target,
      time_created, time_updated)
    VALUES (${AUTOMATION}, ${UUID_PROJECT}, 'session', ${LEAD}, 'nightly', '{"type":"every","every":"1 day"}', 'UTC',
      ${JSON.stringify({ type: "prompt", prompt: "go" })}, ${JSON.stringify({ type: "send", sessionId: LEAD })}, 1000, 1000)`
})

const seedFolder = (layout: Layout["Service"], projectId: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    for (const name of FOLDER_FILES) {
      const file = path.join(layout.project(projectId), name)
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      yield* fs.writeFileString(file, name)
    }
  })

const openDatabase = (layout: Layout["Service"]) =>
  Effect.scoped(Layer.build(Database.layer)).pipe(Effect.provideService(Layout, layout))

describe("20261130000000_project_id", () => {
  it.effect(
    "rewrites UUID and SHA-1 project ids to prj_ ids; a later open moves their folders and leaves a symlink at each old name",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const layout = yield* Layout.make(yield* tempDirectory("vibest-project-id-"))
        yield* seedOldLog
        yield* seedFolder(layout, UUID_PROJECT)
        yield* seedFolder(layout, SHA_PROJECT)

        yield* open()
        assert.deepStrictEqual((yield* fs.readDirectory(layout.projects)).sort(), [SHA_PROJECT, UUID_PROJECT].sort())

        yield* openDatabase(layout)
        assert.strictEqual(yield* inspectSchema(), "ready")

        const projects = yield* sql<{ id: string; directory: string }>`SELECT id, directory FROM project ORDER BY id`
        assert.deepStrictEqual(
          projects.map((row) => row.directory),
          ["/p", "/q"],
        )
        const [first, second] = projects.map((row) => row.id)

        for (const id of [first!, second!]) assert.match(id, PROJECT_ID)
        const moved = [first!, second!, SHA_PROJECT, UUID_PROJECT].sort()
        assert.deepStrictEqual((yield* fs.readDirectory(layout.projects)).sort(), moved)
        assert.strictEqual(yield* fs.readLink(layout.project(UUID_PROJECT)), first)
        assert.strictEqual(yield* fs.readLink(layout.project(SHA_PROJECT)), second)
        yield* fs.writeFileString(path.join(layout.project(UUID_PROJECT), "notes.md"), "through the old path")
        assert.strictEqual(
          yield* fs.readFileString(path.join(layout.project(first!), "notes.md")),
          "through the old path",
        )
        yield* fs.writeFileString(path.join(layout.project(first!), "notes.md"), "notes.md")

        yield* openDatabase(layout)
        assert.deepStrictEqual((yield* fs.readDirectory(layout.projects)).sort(), moved)
        assert.strictEqual(yield* fs.readLink(layout.project(UUID_PROJECT)), first)

        for (const id of [first!, second!])
          for (const name of FOLDER_FILES)
            assert.strictEqual(yield* fs.readFileString(path.join(layout.project(id), name)), name)

        const data = (yield* sql<{ data: string }>`SELECT data FROM event`).map((row) => row.data).join("\n")
        assert.notInclude(data, UUID_PROJECT)
        assert.include(data, `${SHA_PROJECT}0`)
        assert.notInclude(data.replace(`${SHA_PROJECT}0`, ""), SHA_PROJECT)

        assert.deepStrictEqual(
          (yield* sql<{ id: string }>`SELECT aggregate_id AS id FROM event_sequence WHERE id LIKE 'prj_%'`)
            .map((row) => row.id)
            .sort(),
          [first!, second!].sort(),
        )
        assert.deepStrictEqual(yield* sql`SELECT id, project_id AS project FROM session ORDER BY id DESC`, [
          { id: WORKER, project: second },
          { id: LEAD, project: first },
        ])
        assert.deepStrictEqual(yield* sql`SELECT project_id AS project FROM issue`, [{ project: first }])
        assert.deepStrictEqual(yield* sql`SELECT project_id AS project FROM attention`, [{ project: second }])
        assert.deepStrictEqual(yield* sql`SELECT project_id AS project FROM automation`, [{ project: first }])
        assert.deepStrictEqual(yield* sql`SELECT text AS content FROM inbox`, [
          { content: `read ~/.vibest/projects/${first}/notes.md, not ${SHA_PROJECT}0` },
        ])
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(Layer.merge(replaying(), BunServices.layer))),
  )
})
