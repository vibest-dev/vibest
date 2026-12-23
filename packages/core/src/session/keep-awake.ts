import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { Bus, SessionChanged } from "../bus.ts"
import { Config } from "../config.ts"
import { exitedAt, type SessionRow } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { SessionStore } from "./store.ts"

export * as KeepAwake from "./keep-awake.ts"

export class Command extends Context.Service<
  Command,
  { readonly argv: readonly [string, ...Array<string>] | undefined }
>()("@vibest/KeepAwake/Command") {}

export const commandNode = LayerNode.unbound(Command)

const working = (row: SessionRow) =>
  row.process !== null &&
  exitedAt(row) === null &&
  (row.process.placedAt === null || row.openExecution !== null) &&
  row.status !== "blocked"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { argv } = yield* Command

    if (argv === undefined) return
    const bus = yield* Bus.Service
    const config = yield* Config.Service
    const sessionStore = yield* SessionStore.Service
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const [program, ...args] = argv

    const wanted = Effect.gen(function* () {
      if ((yield* config.current).keepAwake === false) return false

      return (yield* sessionStore.listSessions()).some(working)
    })

    const hold = spawner
      .spawn(ChildProcess.make(program, args, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }))
      .pipe(
        Effect.flatMap((handle) => handle.exitCode),
        Effect.scoped,
        Effect.catchTag("PlatformError", (cause) => Effect.logWarning("could not keep the computer awake", { cause })),
      )

    const changed = Stream.fromSubscription(yield* bus.subscribe([SessionChanged]))

    yield* Stream.merge(changed, config.changes).pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapEffect(() => wanted),
      (later) => Stream.concat(Stream.fromEffect(wanted), later),
      Stream.changes,
      Stream.switchMap((awake) => (awake ? Stream.fromEffectDrain(hold) : Stream.empty)),
      Stream.runDrain,
      Effect.forkScoped,
    )
  }),
)

export const node = LayerNode.make({
  name: "@vibest/KeepAwake",
  layer,
  deps: [commandNode, Bus.node, Config.node, SessionStore.node, PlatformNode.childProcessSpawner],
})
