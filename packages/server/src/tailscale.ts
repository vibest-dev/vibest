import { PlatformNode } from "@vibest/core/effect/platform"
import { Host } from "@vibest/plugin/host"
import { TailscaleUnavailable } from "@vibest/schema/device"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, Layer, Schema } from "effect"
import { ChildProcessSpawner } from "effect/process"

export * as Tailscale from "./tailscale.ts"

const BINARIES = [
  "tailscale",
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
] as const

const TIMEOUT = Duration.seconds(10)

const Status = Schema.fromJsonString(
  Schema.Struct({
    BackendState: Schema.String,
    Self: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          DNSName: Schema.optional(Schema.String),
          CapMap: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
        }),
      ),
    ),
  }),
)

const ServeStatus = Schema.fromJsonString(
  Schema.Struct({
    TCP: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
    Web: Schema.optional(
      Schema.NullOr(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            Handlers: Schema.optional(
              Schema.NullOr(Schema.Record(Schema.String, Schema.Struct({ Proxy: Schema.optional(Schema.String) }))),
            ),
          }),
        ),
      ),
    ),
  }),
)

const unavailable = (reason: TailscaleUnavailable["reason"]) => new TailscaleUnavailable({ reason })

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const capture = (
    args: ReadonlyArray<string>,
    [binary, ...others]: ReadonlyArray<string> = BINARIES,
  ): Effect.Effect<Host.Captured | undefined, TailscaleUnavailable> =>
    binary === undefined
      ? Effect.fail(unavailable("not_installed"))
      : Host.capture(binary, args, {
          stdin: "ignore",
          env: { TAILSCALE_BE_CLI: "1" },
          extendEnv: true,
          timeout: TIMEOUT,
          forceKillAfter: Duration.seconds(1),
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.catchReason("PlatformError", "NotFound", () => capture(args, others)),
          Effect.catchTag("PlatformError", () => Effect.fail(unavailable("failed"))),
        )

  const run = Effect.fn("Tailscale.run")(function* (...args: ReadonlyArray<string>) {
    const done = yield* capture(args)

    if (done?.exitCode === 0) return done.stdout
    yield* Effect.logDebug(`tailscale ${args[0]} ${done === undefined ? "did not end" : "failed"}`, {
      exitCode: done?.exitCode,
    })

    return yield* unavailable(/access denied/i.test(done?.stderr ?? "") ? "not_allowed" : "failed")
  })

  return {
    name: Effect.gen(function* () {
      const status = yield* run("status", "--json", "--peers=false").pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Status)),
        Effect.catchTag("SchemaError", () => Effect.fail(unavailable("failed"))),
      )

      const name = status.Self?.DNSName?.replace(/\.$/, "").toLowerCase()

      if (status.BackendState !== "Running" || !name) return yield* unavailable("not_connected")
      const capabilities = status.Self?.CapMap

      if (capabilities && !("https" in capabilities)) return yield* unavailable("https_off")

      return name
    }),

    served: Effect.fn("Tailscale.served")(function* (httpsPort: number) {
      const status = yield* run("serve", "status", "--json").pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(ServeStatus)),
        Effect.catchTag("SchemaError", () => Effect.fail(unavailable("failed"))),
      )

      if (status.TCP?.[String(httpsPort)] === undefined) return undefined

      const handlers = Object.entries(status.Web ?? {})
        .filter(([host]) => host.endsWith(`:${httpsPort}`))
        .flatMap(([, web]) => Object.entries(web.Handlers ?? {}))

      return handlers.length === 1 && handlers[0]![0] === "/" ? (handlers[0]![1].Proxy ?? "") : ""
    }),

    serve: Effect.fn("Tailscale.serve")((httpsPort: number, target: string) =>
      Effect.asVoid(run("serve", "--bg", `--https=${httpsPort}`, target)),
    ),

    off: Effect.fn("Tailscale.off")((httpsPort: number) => Effect.asVoid(run("serve", `--https=${httpsPort}`, "off"))),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Tailscale") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [PlatformNode.childProcessSpawner] })
