import { EnvironmentUpgradeFailed } from "@vibest/schema/environment"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import type { Server } from "@vibest/schema/server"
import { Effect, FileSystem, Scope } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const TO_LOG = 'log=$1; shift; exec "$@" >"$log" 2>&1'
const FAILED = "UpgradeFailed: "

export const upgrader = Effect.gen(function* () {
  const self = yield* VibestCommand
  const { upgradeLog } = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const outlivesVibestd = yield* Scope.make()

  return ({ version, restartAgents }: Server.UpgradeInput) =>
    Effect.gen(function* () {
      const child = yield* spawner
        .spawn(
          ChildProcess.make(
            "sh",
            ["-c", TO_LOG, "sh", upgradeLog, ...self, "upgrade", "--to", version, ...(restartAgents ? ["--yes"] : [])],
            { cwd: "/", detached: true, extendEnv: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
          ),
        )
        .pipe(Scope.provide(outlivesVibestd))

      yield* child.unref
      const code = yield* child.exitCode

      if (code === 0) return
      const said = yield* fs.readFileString(upgradeLog)
      const at = said.lastIndexOf(FAILED)
      const reason = (at < 0 ? said : said.slice(at + FAILED.length)).trim()

      return yield* new EnvironmentUpgradeFailed({ message: reason || `vibest upgrade exited ${code}` })
    }).pipe(
      Effect.catchTag("PlatformError", (e) =>
        Effect.fail(new EnvironmentUpgradeFailed({ message: `cannot run vibest upgrade: ${e.message}` })),
      ),
    )
})
