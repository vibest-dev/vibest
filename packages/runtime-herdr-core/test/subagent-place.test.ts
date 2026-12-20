import { assert, describe, it } from "@effect/vitest"
import { type HcClient, HcError, HcTransportError, type api } from "@vibest/herdr-core-sdk"
import { Effect, FileSystem, Layer, Path, Stream } from "effect"

import { HcConnector, LABEL, make, sessionPlace } from "../src/terminal-runtime.ts"

const HOME = "/run/home.sock"

const hello: api.HelloResult = {
  core: { id: "core-1", name: "home" },
  features: [],
  framed: false,
  generation: 1,
  methods: [],
  version: "0.1.22",
}

type Run = { readonly parent?: string; readonly labels: Readonly<Record<string, string>> }

describe("where herdr shows a session terminal vibest opens", () => {
  it.effect("a subagent under a live parent gets no space or tab; a root session and a parentless subagent do", () =>
    Effect.gen(function* () {
      const runs: Array<Run> = []

      const client: HcClient = {
        socketPath: HOME,
        hello: Effect.succeed(hello),
        subscribe: () => Stream.fail(new HcTransportError({ method: "events.subscribe", message: "no answer" })),
        call: ((method: string, params: Run) => {
          if (method === "terminal.run") runs.push(params)

          return params.parent === "gone"
            ? Effect.fail(new HcError({ method, kind: "not_found", message: "gone" }))
            : Effect.succeed({ address: `t${runs.length}` })
        }) as HcClient["call"],
      }

      const runtime = yield* make({ socket: HOME }).pipe(
        Effect.provideService(HcConnector, { connect: () => Effect.succeed(client) }),
        Effect.provide(Layer.mergeAll(FileSystem.layerNoop({}), Path.layer)),
      )

      const open = (session: string, parent?: string) =>
        runtime.open({
          directory: "/w",
          cwd: "/w",
          projectId: "prj_a",
          launch: { argv: [], env: { VIBEST_SESSION_ID: session } },
          label: session,
          ...(parent !== undefined && { parent: { address: parent, socket: HOME } }),
        })

      yield* open("ses_sub", "t1")
      yield* open("ses_root")
      yield* open("ses_orphan", "gone")

      const [underParent, root, refused, orphan] = runs.map((r) => r.labels)
      assert.strictEqual(underParent?.[LABEL.session], "ses_sub")
      assert.isUndefined(underParent?.[LABEL.space])
      assert.isUndefined(underParent?.[LABEL.tab])
      assert.deepInclude(root, sessionPlace("prj_a", "ses_root"))
      assert.isUndefined(refused?.[LABEL.space])
      assert.deepInclude(orphan, sessionPlace("prj_a", "ses_orphan"))
    }).pipe(Effect.scoped),
  )
})
