import { assert, describe, it } from "@effect/vitest"
import { twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders, withHeaders } from "@vibest/client/client"
import { DIRECTORY_HEADER, ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { Effect, FileSystem } from "effect"

import { httpRequest } from "./http-fixture.ts"

describe("only an environment UUID selects a peer", () => {
  it.effect("search treats a session-shaped string as text both locally and on the selected peer", () =>
    Effect.gen(function* () {
      const { a, b, entryId } = yield* twoMachines()
      const fs = yield* FileSystem.FileSystem
      const query = `mb/${entryId}`

      for (const owner of [a, b]) {
        const headers = { ...cliHeaders(owner.project), ...(owner === b && { [ENVIRONMENT_ID_HEADER]: b.id }) }
        const project = a.raw["server.project"]
        const { memory } = yield* withHeaders(project["project.current"]({ headers: {} }), headers)
        yield* fs.makeDirectory(memory, { recursive: true })
        yield* fs.writeFileString(`${memory}/test.md`, `${owner.id} ${query} & more`)
        const result = yield* withHeaders(project["project.search"]({ headers: {}, query: { query } }), headers)
        assert.deepStrictEqual(result.data, [`memory/test.md:1: ${owner.id} ${query} & more`])
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a forwarded call takes no project from its folder, on neither machine", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()

      const create = (headers: Readonly<Record<string, string>>) =>
        withHeaders(a.raw["server.issue"]["issue.create"]({ headers: {}, payload: { title: "Ship it" } }), {
          ...cliHeaders(),
          ...headers,
        })

      assert.strictEqual((yield* create({ [DIRECTORY_HEADER]: a.directory })).projectId, a.project)

      for (const directory of [a.directory, b.directory]) {
        const refused = yield* Effect.flip(create({ [DIRECTORY_HEADER]: directory, [ENVIRONMENT_ID_HEADER]: b.id }))
        assert.strictEqual(refused._tag, "Forbidden")
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a qualified path or actor filter is malformed, not another route; project ids stay opaque", () =>
    Effect.gen(function* () {
      const { a, b, entryId } = yield* twoMachines()
      const text = `mb/${entryId}`
      const encoded = encodeURIComponent(text)

      for (const headers of [cliHeaders(), { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id }]) {
        for (const path of [`/api/session/${encoded}`, `/api/automation?actorSessionId=${encoded}`]) {
          const result = yield* httpRequest(a.layout.socket, "GET", path, headers)
          assert.strictEqual(result.status, 400, result.body)
          assert.propertyVal(JSON.parse(result.body), "_tag", "InvalidRequest")
        }

        const result = yield* httpRequest(a.layout.socket, "POST", `/api/project/${encoded}/archive`, headers, "{}")
        assert.strictEqual(result.status, 404, result.body)
        assert.propertyVal(JSON.parse(result.body), "_tag", "ProjectNotFound")
        assert.propertyVal(JSON.parse(result.body), "projectId", text)
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
