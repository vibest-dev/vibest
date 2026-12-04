import { assert, describe, it } from "@effect/vitest"
import { caseFoldedWorktrees } from "@vibest/core/paths"
import { randomId } from "@vibest/schema/id"
import type { SessionStart } from "@vibest/schema/session-event"
import { FakeGit, newSessionId, tempDirectory } from "@vibest/testkit/fakes"
import { COMMIT, entryOn, REMOTE, REPOSITORY, repoStack, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect, FileSystem } from "effect"

const sync = (
  b: Effect.Success<ReturnType<typeof repoStack>>,
  call: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>,
  start: SessionStart,
) =>
  call(
    b.raw["server.remote"]["remote.sessionSync"]({
      payload: {
        session: newSessionId(),
        agent: "general",
        name: "x",
        start,
        inputs: [{ key: newSessionId(), content: "x" }],
      },
    }),
  )

describe("remote.sessionSync for a project of several repositories", () => {
  it.effect(
    "remote.sessionSync with a repository list: the one project of exactly those repositories, worktrees under A's folder names; a missing repository, a missing commit and two such projects without --project are refused; --project picks one by id prefix and still checks its repositories",
    () =>
      Effect.gen(function* () {
        const b = yield* repoStack()
        const call = yield* b.as(randomId(), "aproj")
        const git = yield* b.run(FakeGit)
        const x = "https://example.com/o/x"
        const y = "https://example.com/o/y"

        const project = (name: string) =>
          Effect.gen(function* () {
            const dir = yield* tempDirectory(`vibest-b-${name}-`)
            const paths = [`${dir}/one`, `${dir}/two`] as const
            yield* git.repository(paths[0], { ...REPOSITORY, origin: x })
            yield* git.repository(paths[1], { ...REPOSITORY, origin: y })

            const id = yield* b.db.project.createProject(dir, [
              { path: paths[0], remote: x },
              { path: paths[1], remote: y },
            ])

            return { id, dir, paths }
          })

        const syncWanted = (
          repositories: ReadonlyArray<{ folder: string; repository: string; commit: string }>,
          project?: string,
        ) => sync(b, call, { repositories, ...(project !== undefined && { project }) })

        const wanted = [
          { folder: "y", repository: y, commit: COMMIT },
          { folder: "x", repository: x, commit: COMMIT },
        ]

        const first = yield* project("first")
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

        const second = yield* project("second")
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
    "B pairs exact URLs before identity matches, ignores other projects' URL spellings, and refuses folder names that collide on its file system",
    () =>
      Effect.gen(function* () {
        const x = "https://host/o/x"
        const y = "https://host/o/y"

        const attempt = (mode: "scope" | "greedy" | "case", urls: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            const b = yield* repoStack(undefined, {}, mode === "scope" ? x : "https://other/o/s")
            const git = yield* b.run(FakeGit)
            const root = yield* tempDirectory("vibest-b-pair-")
            const rows = urls.map((remote, i) => ({ path: `${root}/r${i}`, remote }))

            for (const row of rows) yield* git.repository(row.path, { ...REPOSITORY, origin: row.remote })
            yield* b.db.project.createProject(root, rows)
            const call = yield* b.as(randomId(), "aproj")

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

            const out = yield* sync(b, call, { repositories })

            return { out, runs: b.runs, root }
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

        const parentProject = (b: Effect.Success<ReturnType<typeof repoStack>>, others: ReadonlyArray<string> = []) =>
          Effect.gen(function* () {
            const parent = yield* tempDirectory("vibest-b-parent-")
            const child = `${parent}/r`
            const rows = [x, ...others].map((remote, i) => ({ path: i === 0 ? child : `${parent}/o${i}`, remote }))
            const git = yield* b.run(FakeGit)

            for (const row of rows) yield* git.repository(row.path, { ...REPOSITORY, origin: row.remote })
            yield* b.db.project.createProject(parent, rows)
            const call = yield* b.as(randomId(), "aproj")

            const synced = sync(b, call, { repository: x, commit: COMMIT })

            return { parent, child, synced }
          })

        const both = yield* repoStack(undefined, {}, x)
        const ambiguous = yield* parentProject(both, ["https://host/o/y"])
        const several = (yield* ambiguous.synced).refused
        assert.include(several, `several projects for ${x}: ${both.project} (${both.directory}), `)
        assert.include(several, `(${ambiguous.parent}); pass --project <id>`)
        assert.lengthOf(both.runs, 0)

        const b = yield* repoStack(undefined, {}, "https://other/o/s")
        const only = yield* parentProject(b)
        yield* only.synced
        assert.strictEqual(b.runs.at(-1)!.root, only.parent)
        assert.deepStrictEqual(b.runs.at(-1)!.folders, [{ name: "r", path: only.child, commit: COMMIT }])
        assert.isUndefined(b.runs.at(-1)!.commit)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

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

            return { path, remote: origin }
          })

        const project = yield* a.db.project.createProject(root, [yield* add("r", REMOTE)])
        const { asEntry } = yield* entryOn({ ...a, project, directory: root })
        yield* add("s", "https://host/o/s")

        const refused = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

        assert.include(refused.notes?.[0]?.message, "mb refused it: ")
        assert.include(refused.notes?.[0]?.message, "has no checkout of https://host/o/s")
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
        const project = yield* a.db.project.createProject(root, [{ path: child, remote: REMOTE }])
        const { asEntry } = yield* entryOn({ ...a, project, directory: root })
        yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )
        assert.strictEqual(b.runs.at(-1)!.commit, COMMIT)
        assert.isUndefined(b.runs.at(-1)!.folders)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "--project chooses before any matching: an exact URL in another project does not veto the named project that has the repository under another URL",
    () =>
      Effect.gen(function* () {
        const x = "https://host/o/x"
        const b = yield* repoStack(undefined, {}, x)
        const root = yield* tempDirectory("vibest-b-named-")
        yield* (yield* b.run(FakeGit)).repository(root, { ...REPOSITORY, origin: `${x}.git` })
        const project = yield* b.db.project.createProject(root, [{ path: root, remote: `${x}.git` }])
        const call = yield* b.as(randomId(), "aproj")

        assert.isUndefined(
          (yield* sync(b, call, { repository: x, identity: "host/o/x", commit: COMMIT, project })).refused,
        )
        assert.strictEqual(b.runs.at(-1)!.root, root)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
