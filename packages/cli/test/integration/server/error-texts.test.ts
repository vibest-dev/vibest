import { assert, describe, it } from "@effect/vitest"
import { MB, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { withHeaders } from "@vibest/client/unix-http"
import { until } from "@vibest/core/fakes/observe"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { Environment } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { Effect } from "effect"

describe("unreachable environment error texts", () => {
  it.effect("uses the environment name, or its id when unnamed, across run and forwarded reads", () =>
    Effect.gen(function* () {
      const unnamed = <T extends { readonly name: Environment.Name }>(row: T): T => ({
        ...row,
        name: "" as Environment.Name,
      })

      const named = yield* twoMachines()
      named.net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* named.net.cutAll("b-host")
      yield* until(
        named.a.cli(named.a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )

      const namedRun = yield* Effect.flip(
        named.asEntry(
          named.a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: named.b.id, prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.strictEqual(namedRun._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        namedRun.message,
        `${MB} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(namedRun.action, `Run it again once vibest environment ls shows ${MB} as connected.`)

      const namedGet = yield* Effect.flip(
        withHeaders(named.a.raw["server.session"]["session.get"]({ params: { sessionId: "ses_deadbeef" } }), {
          ...sessionHeaders({ sessionId: named.entryId, projectId: named.a.project }),
          [ENVIRONMENT_ID_HEADER]: named.b.id,
        }),
      )

      assert.strictEqual(namedGet._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        namedGet.message,
        `${MB} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(namedGet.action, `Run it again once vibest environment ls shows ${MB} as connected.`)

      const blank = yield* twoMachines({
        a: {
          remoteStore: (store) => ({
            ...store,
            environments: Effect.map(store.environments, (rows) => rows.map(unnamed)),
            environment: (id) =>
              Effect.map(store.environment(id), (row) => (row === undefined ? undefined : unnamed(row))),
            addEnvironment: (row) =>
              Effect.map(store.addEnvironment(row), (added) => (added === undefined ? undefined : unnamed(added))),
          }),
        },
      })

      blank.net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* blank.net.cutAll("b-host")
      yield* until(
        blank.a.cli(blank.a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )

      const blankRun = yield* Effect.flip(
        blank.asEntry(
          blank.a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: blank.b.id, prompt: "x", callerEnv: {} },
          }),
        ),
      )

      assert.strictEqual(blankRun._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        blankRun.message,
        `${blank.b.id} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(blankRun.action, `Run it again once vibest environment ls shows ${blank.b.id} as connected.`)

      const blankGet = yield* Effect.flip(
        withHeaders(blank.a.raw["server.session"]["session.get"]({ params: { sessionId: "ses_deadbeef" } }), {
          ...sessionHeaders({ sessionId: blank.entryId, projectId: blank.a.project }),
          [ENVIRONMENT_ID_HEADER]: blank.b.id,
        }),
      )

      assert.strictEqual(blankGet._tag, "EnvironmentUnavailable")
      assert.strictEqual(
        blankGet.message,
        `${blank.b.id} is unreachable: ssh: connect to host b-host port 22: Connection refused`,
      )
      assert.strictEqual(blankGet.action, `Run it again once vibest environment ls shows ${blank.b.id} as connected.`)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
