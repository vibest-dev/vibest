import type { HarnessOption, Harness as PluginHarness } from "@vibest/plugin/effect"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import { firstVersion, isOutdated } from "@vibest/schema/semver"
import type { HarnessChoice, HarnessSetup } from "@vibest/schema/session"
import { HarnessUnavailable } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cache,
  Clock,
  Config,
  Context,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
  Schema,
} from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { PlatformNode } from "./effect/platform.ts"
import { writeAtomic } from "./effect/private-file.ts"
import { listModels, type Model } from "./harness/models.ts"
import { Harnesses, unprovided } from "./harness/registry.ts"
import type { HarnessDefinition } from "./plugin/domains.ts"

export * as Harness from "./harness.ts"

export const cliEnv = (vibest: ReadonlyArray<string>, harness: string) =>
  vibest.length === 1
    ? Effect.succeed({ VIBEST_CLI: vibest[0]! })
    : Effect.fail(
        new HarnessUnavailable({
          harness,
          message:
            "sessions start only from a compiled vibest (pnpm build, then packages/cli/dist/vibest), not from source",
        }),
      )

export const MODELS_TTL = Duration.minutes(5)
export const FAILED_MODELS_TTL = Duration.seconds(30)
const MODEL_CACHE_CAPACITY = 32

const decodeModelCacheKey = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Tuple([Schema.String, Schema.String, Schema.Array(Schema.Tuple([Schema.String, Schema.String]))]),
  ),
)

const LOCATE_ON_PATH =
  'IFS=:; for d in $PATH; do [ -f "$d/$1" ] && [ -x "$d/$1" ] && { printf "%s\\n" "$d/$1"; exit 0; }; done; exit 1'

const VERSION_TIMEOUT = Duration.seconds(3)

const tooOld = (id: string, installed: string, { min, update }: PluginHarness.HarnessVersion) =>
  `${id} ${installed} is too old (requires >= ${min}). ${update === undefined ? `Update ${id} yourself` : `Run ${update.join(" ")}`}`

const modelCacheKey = (id: string, provider: string | null, env?: Readonly<Record<string, string>>) =>
  JSON.stringify([
    id,
    provider ?? "",
    Object.entries(env ?? {}).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  ])

export interface Interface {
  readonly available: (id: string) => Effect.Effect<boolean>
  readonly version: (id: string) => Effect.Effect<string | undefined>
  readonly plugin: (id: string) => Effect.Effect<string, HarnessUnavailable>
  readonly setup: (id: string) => Effect.Effect<HarnessSetup | undefined, HarnessUnavailable>
  readonly install: (id: string, reviewed: string | null) => Effect.Effect<void, HarnessUnavailable>
  readonly models: (
    id: string,
    provider: string | null,
    env?: Readonly<Record<string, string>>,
  ) => Effect.Effect<ReadonlyArray<Model>, HarnessUnavailable>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Harness") {}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const pinned = Context.make(ChildProcessSpawner.ChildProcessSpawner, spawner).pipe(
    Context.add(FileSystem.FileSystem, fs),
    Context.add(Path.Path, path),
  )

  const harnesses = yield* Harnesses.Service
  const self = yield* VibestCommand
  const pkg = self.length === 1 && path.isAbsolute(self[0]!) ? path.dirname(path.dirname(self[0]!)) : undefined

  const beside =
    pkg === undefined
      ? undefined
      : yield* Effect.findFirst(
          [
            path.join(pkg, "harnesses"),
            path.join(pkg, "..", "cli", "harnesses"),
            path.join(pkg, "..", "..", "..", "harnesses"),
          ],
          (dir) => fs.exists(dir).pipe(Effect.orElseSucceed(() => false)),
        ).pipe(Effect.map((found) => Option.getOrElse(found, () => path.join(pkg, "harnesses"))))

  const configuredHarnesses = Option.getOrUndefined(yield* Config.option(Config.String("VIBEST_HARNESSES")))

  const envHarnesses =
    configuredHarnesses && (yield* fs.exists(configuredHarnesses).pipe(Effect.orElseSucceed(() => false)))
      ? configuredHarnesses
      : undefined

  const layout = Option.getOrUndefined(yield* Effect.serviceOption(Layout))
  const materialize = yield* EmbeddedAssets
  const embedded = envHarnesses || layout === undefined ? undefined : materialize(layout.home)?.harnesses
  const plugins = envHarnesses || embedded || beside
  const searchPath = (yield* Config.String("PATH").pipe(Config.withDefault(""))).split(":").filter(Boolean)
  const userHome = yield* Config.String("HOME").pipe(Config.withDefault(""))
  const stablePlugins = layout === undefined || !plugins ? undefined : path.join(layout.home, "harnesses")

  if (stablePlugins !== undefined && plugins && stablePlugins !== plugins)
    yield* linkStable(fs, path, stablePlugins, plugins)

  const listOf = (key: string) => {
    const [id, providerName, entries] = decodeModelCacheKey(key)
    const definition = harnesses.find(id)

    const listing =
      definition === undefined
        ? Effect.fail(unprovided(id, harnesses.all))
        : listModels(definition, providerName === "" ? null : providerName, Object.fromEntries(entries)).pipe(
            Effect.provide(pinned),
          )

    return listing.pipe(
      Effect.result,
      Effect.flatMap((models) => Effect.map(Clock.currentTimeMillis, (listedAt) => ({ models, listedAt }))),
    )
  }

  const cached = yield* Cache.makeWith(listOf, {
    capacity: MODEL_CACHE_CAPACITY,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
  })

  const refreshing = new Set<string>()
  const scope = yield* Effect.scope

  const refresh = (key: string) =>
    listOf(key).pipe(
      Effect.flatMap((listed) => Cache.set(cached, key, listed)),
      Effect.ensuring(Effect.sync(() => refreshing.delete(key))),
    )

  const plugin = Effect.fn("Harness.plugin")(function* (id: string) {
    const unavailable = (message: string) => new HarnessUnavailable({ harness: id, message })
    const definition = harnesses.find(id)

    if (definition === undefined) return yield* unprovided(id, harnesses.all)
    const integration = definition.integration ?? id

    if (path.isAbsolute(integration)) return integration

    if (!plugins)
      return yield* unavailable(
        "VIBEST_HARNESSES is not set, and vibest runs from source; set it to a built harnesses/ directory",
      )
    const dir = path.join(plugins, integration)

    if (!(yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false))))
      return yield* unavailable(`vibest's ${id} plugin is missing: ${dir}`)

    return dir
  })

  const stablePlugin = (id: string) =>
    Effect.map(plugin(id), (dir) =>
      stablePlugins === undefined || path.dirname(dir) !== plugins ? dir : path.join(stablePlugins, path.basename(dir)),
    )

  const setup = Effect.fn("Harness.setup")(function* (id: string) {
    const found = harnesses.find(id)

    if (found === undefined) return yield* unprovided(id, harnesses.all)
    const definition = found.setup

    if (definition === undefined) return undefined
    const context = { home: userHome, pluginDir: yield* stablePlugin(id) }
    const file = definition.file(context)
    const unavailable = (message: string) => new HarnessUnavailable({ harness: id, message: `${file}: ${message}` })
    const present = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))

    const before = present
      ? yield* fs.readFileString(file).pipe(Effect.mapError((e) => unavailable(`cannot be read: ${e.message}`)))
      : undefined

    const change = definition.edit(before, context)

    if (change === undefined) return undefined

    if ("problem" in change) return yield* unavailable(change.problem)

    return { harness: id, description: definition.description, file, before: before ?? null, after: change.after }
  })

  const located = (binary: string) =>
    spawner
      .string(
        ChildProcess.make("/bin/sh", ["-c", LOCATE_ON_PATH, "sh", binary], {
          stdin: "ignore",
          env: { PATH: searchPath.join(":") },
          extendEnv: false,
        }),
      )
      .pipe(
        Effect.map((out) => out.trim() || undefined),
        Effect.orElseSucceed(() => undefined),
      )

  const current = new Map<string, string>()

  const version = Effect.fn("Harness.version")(function* (id: string) {
    const definition = harnesses.find(id)
    const declared = definition?.version

    if (definition === undefined || declared === undefined) return undefined
    const binary = yield* located(definition.binary)

    if (binary === undefined) return undefined
    const known = current.get(id)

    if (known !== undefined) return known

    const output = yield* spawner
      .string(
        ChildProcess.make(binary, ["--version"], {
          stdin: "ignore",
          cwd: userHome,
          env: { HOME: userHome },
          extendEnv: true,
        }),
      )
      .pipe(
        Effect.timeoutOption(VERSION_TIMEOUT),
        Effect.map(Option.getOrUndefined),
        Effect.orElseSucceed(() => undefined),
      )

    const found = output === undefined ? undefined : firstVersion(output)

    if (found !== undefined && !isOutdated(found, declared.min)) current.set(id, found)

    return found
  })

  const keptTarget = (file: string) =>
    Effect.gen(function* () {
      const real = yield* fs.realPath(file)
      const info = yield* fs.stat(real)

      return { path: real, mode: info.mode & 0o7777 }
    }).pipe(Effect.option, Effect.map(Option.getOrUndefined))

  return Service.of({
    setup,
    install: Effect.fn("Harness.install")(function* (id, reviewed) {
      const plan = yield* setup(id)

      if (plan === undefined) return

      if (plan.before !== reviewed)
        return yield* new HarnessUnavailable({
          harness: id,
          message: `${plan.file} changed since you reviewed it; run vibest harness setup ${id} again`,
        })

      const kept = plan.before === null ? undefined : yield* keptTarget(plan.file)

      yield* writeAtomic(fs, path, kept?.path ?? plan.file, plan.after, kept?.mode).pipe(
        Effect.mapError(
          (e) => new HarnessUnavailable({ harness: id, message: `${plan.file} was not written: ${e.message}` }),
        ),
      )
    }),
    available: Effect.fn("Harness.available")((id) =>
      Effect.suspend(() => {
        const definition = harnesses.find(id)

        return definition === undefined
          ? Effect.succeed(false)
          : Effect.map(located(definition.binary), (binary) => binary !== undefined)
      }),
    ),
    version,
    plugin,
    models: Effect.fn("Harness.models")(function* (id, provider, env) {
      const key = modelCacheKey(id, provider, env)
      const listed = yield* Cache.get(cached, key)
      const lifetime = Result.isSuccess(listed.models) ? MODELS_TTL : FAILED_MODELS_TTL
      const stale = (yield* Clock.currentTimeMillis) - listed.listedAt >= Duration.toMillis(lifetime)

      if (stale && !refreshing.has(key)) {
        refreshing.add(key)
        yield* Effect.forkIn(refresh(key), scope)
      }

      return yield* Effect.fromResult(listed.models)
    }),
  })
})

const linkStable = (fs: FileSystem.FileSystem, path: Path.Path, link: string, target: string) =>
  Effect.gen(function* () {
    const current = yield* fs.readLink(link).pipe(Effect.option)

    if (Option.isSome(current) && current.value === target) return

    const staged = path.join(
      path.dirname(link),
      `.harnesses.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}`,
    )

    yield* fs.makeDirectory(path.dirname(link), { recursive: true })
    yield* fs.symlink(target, staged)
    yield* fs.rename(staged, link).pipe(Effect.onError(() => fs.remove(staged, { force: true }).pipe(Effect.ignore)))
  }).pipe(Effect.catch((cause) => Effect.logWarning("harness plugins link not updated", { link, target, cause })))

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Harnesses.node, PlatformNode.childProcessSpawner, PlatformNode.fileSystem, PlatformNode.path],
})

const admit = Effect.fn("Harness.admit")(function* (
  id: string,
  provider: string | null,
  installed: string | undefined,
) {
  const harness = yield* Service
  const harnesses = yield* Harnesses.Service
  const adapter = harnesses.find(id)

  if (adapter === undefined) return yield* unprovided(id, harnesses.all)
  const unavailable = (message: string) => new HarnessUnavailable({ harness: id, message })
  const providerError = adapter.checkProvider?.(provider)

  if (providerError) return yield* unavailable(providerError)

  if (!(yield* harness.available(id))) return yield* unavailable(`${adapter.binary} is not on PATH`)

  if (adapter.version !== undefined && installed !== undefined && isOutdated(installed, adapter.version.min))
    return yield* unavailable(tooOld(id, installed, adapter.version))

  yield* harness.plugin(id)
  const pending = yield* harness.setup(id)

  if (pending !== undefined)
    return yield* unavailable(
      `not set up: ${pending.description}. Run vibest harness setup ${id} to review and apply the change to ${pending.file}`,
    )
})

export const startable = Effect.fn("Harness.startable")(function* (id: string, provider: string | null) {
  const installed = yield* Effect.flatMap(Service, (harness) => harness.version(id))

  yield* admit(id, provider, installed)
})

const discovered = Effect.fn("Harness.discovered")(function* (
  id: string,
  provider: string | null,
  model: string | null,
  env?: Readonly<Record<string, string>>,
) {
  const harness = yield* Service
  const unavailable = (message: string) => new HarnessUnavailable({ harness: id, message })

  const models = yield* harness
    .models(id, provider, env)
    .pipe(Effect.mapError((e) => unavailable(`${id} model discovery failed: ${e.message}`)))

  if (model !== null && !models.some((m) => m.model === model)) {
    const choices = models.map((m) => (m.provider ? `${m.provider}/${m.model}` : m.model)).join(", ")

    return yield* unavailable(
      `${id} does not list model "${model}"${provider ? ` for provider "${provider}"` : ""}; choose one of: ${choices}`,
    )
  }

  return models
})

export const preflight = Effect.fn("Harness.preflight")(function* (
  id: string,
  provider: string | null,
  model: string | null,
  env?: Readonly<Record<string, string>>,
) {
  yield* startable(id, provider)

  return yield* discovered(id, provider, model, env)
})

export const pendingSetups = Effect.fn("Harness.pendingSetups")(function* (only: string | undefined) {
  const harness = yield* Service
  const harnesses = yield* Harnesses.Service

  const installed = Effect.map(
    Effect.forEach(harnesses.all, ({ id }) => Effect.map(harness.available(id), (yes) => (yes ? [id] : []))),
    (ids) => ids.flat(),
  )

  const ids = only === undefined ? yield* installed : [only]
  const plans = yield* Effect.forEach(ids, (id) => harness.setup(id))

  return plans.filter((plan) => plan !== undefined)
})

const versionFields = (definition: HarnessDefinition, installed: string | undefined) => {
  const declared = definition.version

  if (declared === undefined) return {}

  return {
    ...(installed !== undefined && { version: installed }),
    minVersion: declared.min,
    ...(declared.update !== undefined && { update: declared.update }),
  }
}

export const harnessCatalog = Effect.flatMap(Harnesses.Service, (harnesses) =>
  Effect.forEach(
    harnesses.all,
    (definition) =>
      Effect.gen(function* () {
        const { id, binary } = definition
        const installed = yield* Effect.flatMap(Service, (harness) => harness.version(id))

        const found = yield* admit(id, null, installed).pipe(
          Effect.andThen(discovered(id, null, null)),
          Effect.map((models) => ({
            problem: null,
            models: models.map((m) => ({ provider: m.provider, model: m.model, name: m.name, default: m.default })),
          })),
          Effect.catchTag("HarnessUnavailable", (e) => Effect.succeed({ problem: e.message, models: [] })),
        )

        const choice: HarnessChoice = { harness: id, binary, ...found, ...versionFields(definition, installed) }

        return choice
      }),
    { concurrency: "unbounded" },
  ),
)

export const startableOptions = Effect.flatMap(Harnesses.Service, (harnesses) =>
  Effect.forEach(
    harnesses.all,
    ({ id }) =>
      startable(id, null).pipe(
        Effect.as<HarnessOption>({ harness: id, available: true }),
        Effect.catchTag("HarnessUnavailable", (e) =>
          Effect.succeed<HarnessOption>({ harness: id, available: false, problem: e.message }),
        ),
      ),
    { concurrency: "unbounded" },
  ),
)

export const harnessOptions = Effect.map(harnessCatalog, (choices) =>
  choices.map((c): HarnessOption =>
    c.problem === null
      ? { harness: c.harness, available: true }
      : { harness: c.harness, available: false, problem: c.problem },
  ),
)
