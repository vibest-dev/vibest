import { assert, it } from "@effect/vitest"
import { tempDaemonLayout } from "@vibest/core/fakes/directory"
import { Effect } from "effect"

import { services } from "../src/vibestd/platform.bun.ts"
import { runVibest, stopRecorded } from "./run.ts"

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
    }).pipe(Effect.provide(services)),
  45_000,
)
