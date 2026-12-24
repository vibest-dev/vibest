import { SECRETS_KEY_ENV } from "@vibest/schema/caller-env"
import { Config as ConfigFile } from "@vibest/schema/config"
import { ConfigWorktree } from "@vibest/schema/config/worktree"
import { messageOf } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import type { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path, Predicate, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { Bus } from "../bus.ts"
import { Config } from "../config.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Secret } from "../secret/secret.ts"
import { shownTail } from "../session/screen.ts"

export * as WorktreeSetup from "./setup.ts"

export class SetupFailed extends Schema.TaggedError<SetupFailed>()("SetupFailed", { message: Schema.String }) {}

export interface Target {
  readonly sessionId: Session.Id
  readonly projectId: string
  readonly checkout: string
  readonly directory: string
}

const RepositoryConfig = Schema.Struct({
  worktree: Schema.optional(Schema.Struct({ setup: ConfigWorktree.Info.fields.setup })),
})

const KEPT =
  "The worktree is kept; send the session its task again and the agent starts there without the setup command."

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const config = yield* Config.Service
  const harness = yield* Harness.Service
  const secrets = yield* Secret.Service
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const archived = (id: Session.Id) =>
    Effect.gen(function* () {
      const subscription = yield* bus.subscribe([SessionEvent.Archived])

      yield* Stream.fromSubscription(subscription).pipe(
        Stream.takeUntil((event) => event.data.sessionId === id),
        Stream.runDrain,
      )
    }).pipe(Effect.scoped)

  const repositoryCommand = (checkout: string) => {
    const file = path.join(checkout, ".vibest", "vibest.json")
    const unusable = (cause: unknown) => new SetupFailed({ message: `${file}: ${messageOf(cause)}\n${KEPT}` })

    return fs.readFileString(file).pipe(
      Effect.flatMap((text) =>
        Effect.try({
          try: () => Schema.decodeUnknownSync(RepositoryConfig)(ConfigFile.parse(text)).worktree?.setup,
          catch: unusable,
        }),
      ),
      Effect.catchTag("PlatformError", (e) =>
        Predicate.isTagged(e.reason, "NotFound") ? Effect.succeed(undefined) : Effect.fail(unusable(e)),
      ),
    )
  }

  const execute = (command: string, { sessionId, projectId, directory }: Target) =>
    Effect.gen(function* () {
      const folder = layout.sessionFolder(projectId, sessionId)
      const log = path.join(folder, "setup.log")
      yield* fs.makeDirectory(folder, { recursive: true })

      const handle = yield* spawner.spawn(
        ChildProcess.make("/bin/sh", ["-c", command], {
          cwd: directory,
          stdin: "ignore",
          env: { PATH: yield* harness.path, [SECRETS_KEY_ENV]: "" },
          extendEnv: true,
        }),
      )

      yield* Stream.run(handle.all, fs.sink(log))
      const code = yield* handle.exitCode

      if (code === 0) return
      const tail = shownTail((yield* fs.readFileString(log)).trimEnd())

      return yield* new SetupFailed({
        message: secrets.redact(
          `the setup command exited ${code}: ${command}\n${KEPT} All output is in ${log}; its last lines:\n\n${tail}`,
        ),
      })
    }).pipe(
      Effect.scoped,
      Effect.catchTag("PlatformError", (e) =>
        Effect.fail(new SetupFailed({ message: `the setup command could not run: ${e.message}` })),
      ),
    )

  return {
    run: Effect.fn("WorktreeSetup.run")(function* (target: Target) {
      const command = (yield* repositoryCommand(target.checkout)) ?? (yield* config.current).worktree?.setup

      if (command) yield* Effect.raceFirst(execute(command, target), archived(target.sessionId))
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/WorktreeSetup") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Config.node,
    Harness.node,
    Secret.node,
    PlatformNode.layout,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.childProcessSpawner,
  ],
})
