import { assert, it } from "@effect/vitest"
import { tempDaemonLayout } from "@vibest/core/fakes/directory"
import { runVibest, stopRecorded } from "@vibest/testkit/fakes"
import { Effect } from "effect"

import * as Platform from "#platform"

it.live(
  "the compiled binary runs mcp exec without external wasm assets",
  () =>
    Effect.gen(function* () {
      const layout = yield* tempDaemonLayout()
      const env = { HOME: layout.home, VIBEST_HOME: layout.home, TMPDIR: layout.home }

      const result = yield* runVibest(layout.home, env, ["mcp", "exec", "return 40 + 2"]).pipe(
        Effect.timeout("30 seconds"),
        Effect.ensuring(stopRecorded(layout.serverInfo)),
      )

      assert.strictEqual(result.code, 0, result.stderr)
      assert.deepInclude(JSON.parse(result.stdout), { outcome: "succeeded", value: 42 })
    }).pipe(Effect.provide(Platform.services)),
  45_000,
)
