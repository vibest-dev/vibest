import { assert, describe, it } from "@effect/vitest"
import { Location } from "@vibest/core/location"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { Environment } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { Location as LocationSchema } from "@vibest/schema/location"
import { Project } from "@vibest/schema/project"
import { Effect, Layer } from "effect"

const location = Location.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(ProjectStore.Service, {
        projectDirectory: (id: string) =>
          Effect.succeed(id === "prj_0123456789abAAAAAAAAAAAAAA" ? "/code/a" : undefined),
      }),
      Layer.mock(SessionStore.Service, {
        environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
        sessionDirectory: (id: string) => Effect.succeed(id === "ses_a" ? "/worktrees/a" : undefined),
        projectOfSession: (id: string) =>
          Effect.succeed(id === "ses_a" ? Project.Id.make("prj_0123456789abAAAAAAAAAAAAAA") : undefined),
      }),
      Layer.succeed(Layout, { project: (id: string) => `/home/.vibest/projects/${id}` } as never),
    ),
  ),
)

const resolve = (query: LocationSchema.Query) =>
  Effect.flatMap(Location.Service, (service) => service.resolve(LocationSchema.refOf(query)))

describe("Location", () => {
  it.effect("a session names its worktree, a project its repository, a folder its vibest folder", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* resolve({ "location[session]": "ses_a" }), {
        info: { type: "session", sessionId: "ses_a", directory: "/worktrees/a" },
        projectId: "prj_0123456789abAAAAAAAAAAAAAA",
        directory: "/worktrees/a",
      })
      assert.strictEqual(
        (yield* resolve({ "location[project]": "prj_0123456789abAAAAAAAAAAAAAA" })).directory,
        "/code/a",
      )
      assert.deepStrictEqual((yield* resolve({ "location[folder]": "prj_0123456789abAAAAAAAAAAAAAA" })).info, {
        type: "folder",
        projectId: "prj_0123456789abAAAAAAAAAAAAAA",
        directory: "/home/.vibest/projects/prj_0123456789abAAAAAAAAAAAAAA",
      })
    }).pipe(Effect.provide(location)),
  )

  it.effect("an unknown id, no location or two locations is LocationNotFound", () =>
    Effect.gen(function* () {
      for (const query of [
        { "location[session]": "ses_b" },
        { "location[project]": "prj_0123456789abBBBBBBBBBBBBBB" },
        { "location[folder]": "prj_0123456789abBBBBBBBBBBBBBB" },
        {},
        { "location[session]": "ses_a", "location[project]": "prj_0123456789abAAAAAAAAAAAAAA" },
      ])
        assert.strictEqual((yield* Effect.flip(resolve(query)))._tag, "LocationNotFound", JSON.stringify(query))
    }).pipe(Effect.provide(location)),
  )
})
