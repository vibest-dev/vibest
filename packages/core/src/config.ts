import { Config as ConfigFile } from "@vibest/schema/config"
import type { ConfigCodemode } from "@vibest/schema/config/codemode"
import type { ConfigPlugin } from "@vibest/schema/config/plugin"
import type { ConfigProvider } from "@vibest/schema/config/provider"
import type { ConfigWorktree } from "@vibest/schema/config/worktree"
import { messageOf } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, FileSystem, Layer, Path, Predicate, PubSub, Ref, Schema, Stream } from "effect"

import { PlatformNode } from "./effect/platform.ts"

export * as Config from "./config.ts"

export interface Loaded {
  readonly plugins: ReadonlyArray<ConfigPlugin.Entry>
  readonly concurrency: Schema.Json | undefined
  readonly maxMessagesPerTurn: number
  readonly defaultVibestHarness: string | undefined
  readonly defaultVibestRuntime: string | undefined
  readonly defaultVibestAgent: string | undefined
  readonly providers: ConfigProvider.Info | undefined
  readonly codemode: ConfigCodemode.Info | undefined
  readonly worktree: ConfigWorktree.Info | undefined
  readonly relays: ReadonlyArray<string> | undefined
  readonly problems: ReadonlyArray<string>
  readonly providersProblem: string | undefined
  readonly codemodeProblem: string | undefined
  readonly unreadable: string | undefined
}

export const empty: Loaded = {
  plugins: [],
  concurrency: undefined,
  maxMessagesPerTurn: ConfigFile.DEFAULT_MAX_MESSAGES_PER_TURN,
  defaultVibestHarness: undefined,
  defaultVibestRuntime: undefined,
  defaultVibestAgent: undefined,
  providers: undefined,
  codemode: undefined,
  worktree: undefined,
  relays: [],
  problems: [],
  providersProblem: undefined,
  codemodeProblem: undefined,
  unreadable: undefined,
}

export type Read =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable"; readonly message: string }

const parsed = (text: string): { readonly raw: Schema.Json } | { readonly failure: string } => {
  try {
    return { raw: ConfigFile.parse(text) }
  } catch (cause) {
    return { failure: messageOf(cause) }
  }
}

export const merge = (previous: Loaded, read: Read): Loaded => {
  if (read.kind === "missing") return empty
  const text = read.kind === "text" ? parsed(read.text) : { failure: read.message }

  if ("failure" in text)
    return {
      ...previous,
      problems: [],
      providersProblem: undefined,
      codemodeProblem: undefined,
      unreadable: text.failure,
    }
  const found = ConfigFile.diagnose(text.raw)

  return {
    plugins: found.pluginsInvalid ? previous.plugins : found.plugins,
    concurrency: found.concurrencyInvalid ? previous.concurrency : found.concurrency,
    maxMessagesPerTurn: found.maxMessagesPerTurn,
    defaultVibestHarness: found.defaultVibestHarnessInvalid
      ? previous.defaultVibestHarness
      : found.defaultVibestHarness,
    defaultVibestRuntime: found.defaultVibestRuntimeInvalid
      ? previous.defaultVibestRuntime
      : found.defaultVibestRuntime,
    defaultVibestAgent: found.defaultVibestAgentInvalid ? previous.defaultVibestAgent : found.defaultVibestAgent,
    providers: found.providersProblem === undefined ? found.providers : previous.providers,
    codemode: found.codemodeProblem === undefined ? found.codemode : previous.codemode,
    worktree: found.worktreeInvalid ? previous.worktree : found.worktree,
    relays: found.relays,
    problems: found.problems,
    providersProblem: found.providersProblem,
    codemodeProblem: found.codemodeProblem,
    unreadable: undefined,
  }
}

export interface Interface {
  readonly current: Effect.Effect<Loaded>
  readonly changes: Stream.Stream<Loaded>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Config") {}

export const DEBOUNCE = Duration.millis(100)

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const state = yield* Ref.make(empty)
  const published = yield* PubSub.unbounded<Loaded>()

  const read = Effect.suspend(() => fs.readFileString(layout.config)).pipe(
    Effect.map((text): Read => ({ kind: "text", text })),
    Effect.catchTag("PlatformError", (error) =>
      Effect.succeed<Read>(
        Predicate.isTagged(error.reason, "NotFound")
          ? { kind: "missing" }
          : { kind: "unreadable", message: messageOf(error) },
      ),
    ),
  )

  const current = Effect.flatMap(read, (next) => Ref.updateAndGet(state, (previous) => merge(previous, next)))
  const name = path.basename(layout.config)

  yield* fs.watch(layout.home).pipe(
    Stream.filter((event) => path.basename(event.path) === name),
    Stream.debounce(DEBOUNCE),
    Stream.runForEach(() => Effect.flatMap(current, (loaded) => PubSub.publish(published, loaded))),
    Effect.catch((cause) => Effect.logWarning("vibest.json watch failed", { cause })),
    Effect.forkScoped,
  )

  return Service.of({ current, changes: Stream.fromPubSub(published) })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path],
})

export const testLayer = (loaded: Partial<Loaded> = {}) =>
  Layer.succeed(Service, Service.of({ current: Effect.succeed({ ...empty, ...loaded }), changes: Stream.never }))
