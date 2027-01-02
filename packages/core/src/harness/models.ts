import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import type { HarnessListingReason } from "@vibest/schema/session"
import { Cause, Config, Data, Effect, Predicate, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import type { HarnessDefinition } from "../plugin/domains.ts"

export const Model = Schema.Struct({
  harness: Schema.String,
  provider: Schema.NullOr(Schema.String),
  model: Schema.String,
  name: Schema.String,
  description: Schema.String,
  default: Schema.Boolean,
  resolved: Schema.optionalKey(Schema.String),
  efforts: Schema.optionalKey(Schema.Array(Schema.String)),
})

export type Model = typeof Model.Type

export type RawModel = PluginHarness.RawModel

export class ListingFailed extends Data.TaggedError("ListingFailed")<{
  readonly reason: HarnessListingReason
  readonly message: string
}> {}

export const MODELS_TIMEOUT = "15 seconds"
export const MODELS_OUTPUT_LIMIT = 1024 * 1024

export const normalizeModels = (
  harness: string,
  provider: string | null,
  raw: ReadonlyArray<RawModel>,
): ReadonlyArray<Model> =>
  raw
    .values()
    .map((r) => ({
      harness,
      provider: r.provider ?? provider,
      model: r.model,
      name: r.name || r.model,
      description: r.description ?? "",
      default: r.default,
      ...(r.resolved !== undefined && { resolved: r.resolved }),
      ...(r.efforts !== undefined && { efforts: r.efforts }),
    }))
    .filter((m) => !provider || m.provider === provider)
    .toArray()

export const listModels = Effect.fn("listModels")(function* (
  adapter: HarnessDefinition,
  provider: string | null,
  env?: Readonly<Record<string, string>>,
) {
  const { id, binary, models: lister } = adapter

  if (lister === undefined) return []
  const noList = (message: string) => new ListingFailed({ reason: "no_list", message })
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const cwd = yield* Config.String("HOME").pipe(Config.withDefault(""), Effect.orDie)

  const stdin =
    lister.request === undefined
      ? "ignore"
      : Stream.concat(Stream.make(new TextEncoder().encode(lister.request)), Stream.never)

  const tooMuch = noList(`${binary} printed more than ${MODELS_OUTPUT_LIMIT} bytes while listing its models`)

  const lines = yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(binary, lister.args(provider), {
          stdin,
          cwd,
          env: { HOME: cwd, ...env },
          extendEnv: true,
        }),
      )

      const seen: Array<string> = []
      let bytes = 0

      const read = handle.all.pipe(
        Stream.mapEffect((chunk) => {
          bytes += chunk.length

          return bytes > MODELS_OUTPUT_LIMIT ? Effect.fail(tooMuch) : Effect.succeed(chunk)
        }),
        Stream.decodeText,
        Stream.splitLines,
        Stream.tap((line) => Effect.sync(() => seen.push(line))),
        Stream.takeUntil(() => lister.request !== undefined && lister.answer(seen) !== undefined),
        Stream.runDrain,
      )

      const exited = handle.exitCode.pipe(
        Effect.ignore,
        Effect.andThen(handle.kill({ forceKillAfter: "1 second" }).pipe(Effect.ignore)),
        Effect.andThen(Effect.never),
      )

      yield* Effect.raceFirst(read, exited)

      return seen
    }),
  ).pipe(
    Effect.timeout(MODELS_TIMEOUT),
    Effect.mapError((e) =>
      Predicate.isTagged(e, "ListingFailed")
        ? e
        : Cause.isTimeoutError(e)
          ? new ListingFailed({
              reason: "timeout",
              message: `${binary} did not list its models within ${MODELS_TIMEOUT}`,
            })
          : new ListingFailed({
              reason: "failed",
              message: `${binary} could not be run to list its models: ${e.message}`,
            }),
    ),
  )

  const raw = lister.answer(lines)

  if (!raw) {
    const last = lines.findLast((l) => l.trim())?.trim()

    return yield* noList(`${binary} gave no model list${last ? `: ${last}` : ""}`)
  }

  const models = normalizeModels(id, provider, raw)

  if (models.length === 0)
    return yield* noList(`${binary} lists no models${provider ? ` for provider "${provider}"` : ""}`)

  return models
})
