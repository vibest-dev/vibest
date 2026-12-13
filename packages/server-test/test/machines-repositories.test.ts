import { assert, describe, it } from "@effect/vitest"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { Identity } from "@vibest/core/identity"
import { Inbound } from "@vibest/core/machine/inbound"
import { caseFoldedWorktrees } from "@vibest/core/paths"
import { RepositoryUrl } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { type RunInput, Session as CoreSession } from "@vibest/core/session"
import { randomId } from "@vibest/schema/id"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import type { SessionStart } from "@vibest/schema/session-event"
import { newSessionId, tempDirectory } from "@vibest/testkit/fakes"
import { COMMIT, entryOn, MB, REMOTE, REPOSITORY, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { databaseWithBusAndSql } from "@vibest/testkit/unit-helpers"
import { Effect, FileSystem, Layer } from "effect"

const inboundOn = Effect.gen(function* () {
  const runs: Array<RunInput> = []

  const sessions = Layer.mock(CoreSession.Service, {
    run: (input: RunInput) =>
      Effect.sync(() => {
        runs.push(input)

        return {
          sessionId: Session.Id.make(input.id ?? newSessionId()),
          harness: "pi" as const,
          provider: undefined,
          model: undefined,
          runtime: input.runtime ?? "herdr",
          decisions: {},
          trace: [],
        }
      }),
  })

  const context = yield* Layer.build(
    Inbound.layer.pipe(
      Layer.provideMerge(sessions),
      Layer.provideMerge(Layer.succeed(Identity.Service, { id: randomId(), name: "mb" })),
      Layer.provideMerge(FakeGit.layers),
      Layer.provideMerge(databaseWithBusAndSql(":memory:")),
    ),
  )

  const inbound = yield* Effect.provideContext(Inbound.Service, context)
  const git = yield* Effect.provideContext(FakeGit, context)
  const projects = yield* Effect.provideContext(ProjectStore.Service, context)

  const project = (rows: ReadonlyArray<{ readonly path: string; readonly url: string }>, root?: string) =>
    Effect.gen(function* () {
      const dir = root ?? (yield* tempDirectory("vibest-b-project-"))

      for (const row of rows) yield* git.repository(row.path, { ...REPOSITORY, origin: row.url })

      return { id: yield* projects.createProject(dir, rows), dir }
    })

  const sync = (start: SessionStart) =>
    inbound
      .run(randomId(), "aproj", undefined, { agent: "general", title: "x", start, prompt: "x", requestId: randomId() })
      .pipe(
        Effect.match({
          onFailure: (error) => ({ refused: error.message }),
          onSuccess: () => ({ refused: undefined }),
        }),
        Effect.provideService(RepositoryUrl.Service, { hostName: (alias) => Effect.succeed(alias) }),
      )

  return { runs, project, sync }
})

describe("Inbound.run for a project of several repositories", () => {
  it.effect(
    "a repository list: the one project of exactly those repositories, worktrees under A's folder names; a missing repository, a missing commit and two such projects without --project are refused; --project picks one by id prefix and still checks its repositories",
    () =>
      Effect.gen(function* () {
        const b = yield* inboundOn
        const x = "https://example.com/o/x"
        const y = "https://example.com/o/y"

        const twoRepositories = Effect.gen(function* () {
          const dir = yield* tempDirectory("vibest-b-two-")
          const paths = [`${dir}/one`, `${dir}/two`] as const

          const { id } = yield* b.project(
            [
              { path: paths[0], url: x },
              { path: paths[1], url: y },
            ],
            dir,
          )

          return { id, dir, paths }
        })

        const syncWanted = (
          repositories: ReadonlyArray<{ folder: string; repository: string; commit: string }>,
          project?: string,
        ) => b.sync({ repositories, ...(project !== undefined && { projectId: project }) })

        const wanted = [
          { folder: "y", repository: y, commit: COMMIT },
          { folder: "x", repository: x, commit: COMMIT },
        ]

        const first = yield* twoRepositories
        assert.isUndefined((yield* syncWanted(wanted)).refused)
        assert.strictEqual(b.runs.at(-1)!.root, first.dir)
        assert.deepStrictEqual(b.runs.at(-1)!.folders, [
          { name: "y", path: first.paths[1], commit: COMMIT },
          { name: "x", path: first.paths[0], commit: COMMIT },
        ])
        assert.isUndefined(b.runs.at(-1)!.commit)

        const lacking = (yield* syncWanted([
          ...wanted,
          { folder: "z", repository: "https://example.com/o/z", commit: COMMIT },
        ])).refused

        assert.include(lacking, "has no checkout of https://example.com/o/z")
        assert.include(lacking, "vibest project add")

        const noCommit = (yield* syncWanted([wanted[0]!, { ...wanted[1]!, commit: "fedcba9" }])).refused
        assert.include(noCommit, `${first.paths[0]} does not have fedcba9: push it and fetch it there`)

        const second = yield* twoRepositories
        const several = (yield* syncWanted(wanted)).refused
        assert.include(
          several,
          `several projects for ${y}, ${x}: ${first.id} (${first.dir}), ${second.id} (${second.dir}); pass --project`,
        )
        assert.isUndefined((yield* syncWanted(wanted, second.id.slice(0, 20))).refused)
        assert.strictEqual(b.runs.at(-1)!.root, second.dir)

        const notHolding = (yield* syncWanted([wanted[0]!], second.id)).refused
        assert.include(notHolding, `project ${second.id} (${second.dir}) does not hold exactly ${y}`)
        const unknown = (yield* syncWanted(wanted, "nosuch")).refused
        assert.include(unknown, "has no project nosuch; its projects:")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "pairs exact URLs before identity matches, ignores other projects' URL spellings, and refuses folder names that collide on its file system",
    () =>
      Effect.gen(function* () {
        const x = "https://host/o/x"
        const y = "https://host/o/y"

        const attempt = (mode: "scope" | "greedy" | "case", urls: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            const b = yield* inboundOn

            if (mode === "scope") {
              const other = yield* tempDirectory("vibest-b-other-")
              yield* b.project([{ path: other, url: x }], other)
            }

            const root = yield* tempDirectory("vibest-b-pair-")
            yield* b.project(
              urls.map((url, i) => ({ path: `${root}/r${i}`, url })),
              root,
            )

            const entry = (folder: string, repository: string, identity: string) => ({
              folder,
              repository,
              identity,
              commit: COMMIT,
            })

            const repositories =
              mode === "greedy"
                ? [entry("a", "https://HOST/o/x", "host/o/x"), entry("b", x, "host/o/x")]
                : [
                    entry(mode === "case" ? "Tools" : "a", x, "host/o/x"),
                    entry(mode === "case" ? "tools" : "b", y, "host/o/y"),
                  ]

            return { out: yield* b.sync({ repositories }), runs: b.runs, root }
          })

        const scope = yield* attempt("scope", [`${x}.git`, y])
        assert.isUndefined(scope.out.refused)
        assert.strictEqual(scope.runs.at(-1)!.root, scope.root)

        const greedy = yield* attempt("greedy", [x, `${x}.git`])
        assert.isUndefined(greedy.out.refused)
        assert.deepStrictEqual(
          greedy.runs.at(-1)!.folders?.map((f) => [f.name, f.path]),
          [
            ["a", `${greedy.root}/r1`],
            ["b", `${greedy.root}/r0`],
          ],
        )

        const folded = yield* attempt("case", [x, y])
        assert.strictEqual(folded.out.refused !== undefined, caseFoldedWorktrees)
        assert.lengthOf(folded.runs, caseFoldedWorktrees ? 0 : 1)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a single-repository request: refused when several projects hold the repository, even one of several repositories; run at A's commit inside a project folder that holds only that checkout",
    () =>
      Effect.gen(function* () {
        const x = "https://host/o/x"

        const parentProject = (b: Effect.Success<typeof inboundOn>, others: ReadonlyArray<string> = []) =>
          Effect.gen(function* () {
            const parent = yield* tempDirectory("vibest-b-parent-")
            const child = `${parent}/r`
            const rows = [x, ...others].map((url, i) => ({ path: i === 0 ? child : `${parent}/o${i}`, url }))
            yield* b.project(rows, parent)

            return { parent, child, synced: b.sync({ repository: x, commit: COMMIT }) }
          })

        const both = yield* inboundOn
        const plain = yield* tempDirectory("vibest-b-plain-")
        const own = yield* both.project([{ path: plain, url: x }], plain)
        const ambiguous = yield* parentProject(both, ["https://host/o/y"])
        const several = (yield* ambiguous.synced).refused
        assert.include(several, `several projects for ${x}: ${own.id} (${plain}), `)
        assert.include(several, `(${ambiguous.parent}); pass --project <id>`)
        assert.lengthOf(both.runs, 0)

        const b = yield* inboundOn
        const only = yield* parentProject(b)
        yield* only.synced
        assert.strictEqual(b.runs.at(-1)!.root, only.parent)
        assert.deepStrictEqual(b.runs.at(-1)!.folders, [{ name: "r", path: only.child, commit: COMMIT }])
        assert.isUndefined(b.runs.at(-1)!.commit)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "--project chooses before any matching: an exact URL in another project does not veto the named project that has the repository under another URL",
    () =>
      Effect.gen(function* () {
        const x = "https://host/o/x"
        const b = yield* inboundOn
        const other = yield* tempDirectory("vibest-b-other-")
        yield* b.project([{ path: other, url: x }], other)
        const root = yield* tempDirectory("vibest-b-named-")
        const { id } = yield* b.project([{ path: root, url: `${x}.git` }], root)

        assert.isUndefined(
          (yield* b.sync({ repository: x, identity: "host/o/x", commit: COMMIT, projectId: id })).refused,
        )
        assert.strictEqual(b.runs.at(-1)!.root, root)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})

describe("A sends the project's repositories", () => {
  it.effect(
    "A reads the project folder at each run: a repository cloned beside a running project's checkout is sent, so B lacking it refuses and starts nothing",
    () =>
      Effect.gen(function* () {
        const { a, b } = yield* twoMachines()
        const fs = yield* FileSystem.FileSystem
        const root = yield* tempDirectory("vibest-a-grow-")
        const git = yield* a.run(FakeGit)

        const add = (name: string, origin: string) =>
          Effect.gen(function* () {
            const path = `${root}/${name}`
            yield* fs.makeDirectory(path)
            yield* git.repository(path, { ...REPOSITORY, origin })

            return { path, url: origin }
          })

        const project = Project.Id.make(yield* a.db.project.createProject(root, [yield* add("r", REMOTE)]))
        const { asEntry } = yield* entryOn({ ...a, project, directory: root })
        yield* add("s", "https://host/o/s")

        const refused = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: { agent: "general", machine: MB, prompt: "x", callerEnv: {} },
            }),
          ),
        )

        assert.strictEqual(refused._tag, "NoProject")
        assert.include(refused.message, "has no checkout of https://host/o/s")
        assert.lengthOf(b.runs, 0)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a project folder holding one checkout is sent as a single-repository start, pinned at that checkout's commit",
    () =>
      Effect.gen(function* () {
        const { a, b } = yield* twoMachines()
        const fs = yield* FileSystem.FileSystem
        const root = yield* tempDirectory("vibest-a-one-child-")
        const child = `${root}/shop`
        yield* fs.makeDirectory(child)
        yield* (yield* a.run(FakeGit)).repository(child, { ...REPOSITORY, origin: REMOTE })

        const project = Project.Id.make(yield* a.db.project.createProject(root, [{ path: child, url: REMOTE }]))

        const { asEntry } = yield* entryOn({ ...a, project, directory: root })
        yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: MB, prompt: "x", callerEnv: {} },
          }),
        )
        assert.strictEqual(b.runs.at(-1)!.commit, COMMIT)
        assert.isUndefined(b.runs.at(-1)!.folders)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
