import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { Host } from "@vibest/plugin/host"
import { InvalidRequest } from "@vibest/schema/error"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import { firstVersion, isOutdated } from "@vibest/schema/semver"
import type {
  HarnessInfo,
  HarnessListing,
  HarnessModel,
  HarnessSetup,
  HarnessStatus,
  HarnessUpgradePlan,
} from "@vibest/schema/session"
import { HarnessListingFailed, HarnessNotFound, HarnessUnavailable } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cache,
  Clock,
  Config,
  Context,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Random,
  Result,
  Schema,
} from "effect"
import { ChildProcessSpawner } from "effect/process"

import { Bus, HarnessChanged } from "./bus.ts"
import { PlatformNode } from "./effect/platform.ts"
import { writeAtomic } from "./effect/private-file.ts"
import { ListingFailed, listModels, type Model } from "./harness/models.ts"
import { Harnesses, unprovided } from "./harness/registry.ts"
import { upgradePlan } from "./harness/upgrade.ts"
import { LoginShell } from "./login-shell.ts"
import type { HarnessDefinition } from "./plugin/domains.ts"

export * as Harness from "./harness.ts"

export const cliEnv = (vibest: ReadonlyArray<string>, harness: string) =>
  vibest.length === 1
    ? Effect.succeed({ VIBEST_CLI_PATH: vibest[0]! })
    : Effect.fail(
        new HarnessUnavailable({
          harness,
          message:
            "sessions start only from a compiled vibest (pnpm build, then packages/cli/dist/vibest), not from source",
        }),
      )

export const MODELS_TTL = Duration.minutes(5)
export const FAILED_MODELS_TTL = Duration.seconds(30)
const CACHE_CAPACITY = 32

const decodeModelCacheKey = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Tuple([Schema.String, Schema.String, Schema.Array(Schema.Tuple([Schema.String, Schema.String]))]),
  ),
)

const VERSION_TIMEOUT = Duration.seconds(3)

interface Checked {
  readonly onPath: boolean
  readonly version: string | undefined
  readonly fails: boolean
}

const checked = ({ stdout, stderr, exitCode }: Host.Captured): Checked => {
  const version = firstVersion(stdout) ?? (exitCode === 0 ? firstVersion(stderr) : undefined)

  return { onPath: true, version, fails: version === undefined && exitCode !== 0 }
}

const UNKNOWN_VERSION: Checked = { onPath: true, version: undefined, fails: false }

const MISSING: Checked = { ...UNKNOWN_VERSION, onPath: false }

const upgradeArgv = (id: string) => ["vibest", "harness", "upgrade", id]

const setupArgv = (id: string) => ["vibest", "harness", "setup", id]

const tooOld = (id: string, installed: string, { min, beforeUpdate }: PluginHarness.HarnessVersion) =>
  `${id} ${installed} is too old (requires >= ${min}). ${beforeUpdate === undefined ? "Run" : `${beforeUpdate} Then run`} ${upgradeArgv(id).join(" ")}`

const doesNotStart = ({ id, binary, version }: HarnessDefinition) =>
  `${id} does not start. ${version?.beforeUpdate === undefined ? `Run ${binary} --version to see why, then` : `${version.beforeUpdate} Then`} run vibest again`

const modelCacheKey = (id: string, provider: string | null, env?: Readonly<Record<string, string>>) =>
  JSON.stringify([
    id,
    provider ?? "",
    Object.entries(env ?? {}).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  ])

interface Listed {
  readonly models: Result.Result<ReadonlyArray<Model>, ListingFailed>
  readonly stamp: string
  readonly listedAt: number
  readonly againAt: number
}

export interface ModelListing {
  readonly models: ReadonlyArray<Model>
  readonly failure: ListingFailed | null
  readonly listedAt: number
}

export interface ModelVariants {
  readonly providerId: string
  readonly id: string
  readonly name: string
  readonly variants: ReadonlyArray<string>
}

export interface Interface {
  readonly available: (id: string) => Effect.Effect<boolean>
  readonly lookUp: (id: string) => Effect.Effect<Checked>
  readonly path: Effect.Effect<string>
  readonly followLoginShell: (id: string) => Effect.Effect<Fiber.Fiber<void>>
  readonly loginEnv: (name: string) => Effect.Effect<string | undefined>
  readonly check: (id: string) => Effect.Effect<Checked>
  readonly upgrade: (id: string, status: HarnessStatus) => Effect.Effect<HarnessUpgradePlan | undefined>
  readonly seen: (id: string, status: HarnessStatus) => Effect.Effect<void>
  readonly plugin: (id: string) => Effect.Effect<string, HarnessUnavailable>
  readonly setup: (id: string) => Effect.Effect<HarnessSetup | undefined, HarnessUnavailable>
  readonly install: (id: string, reviewed: string | null) => Effect.Effect<void, HarnessUnavailable>
  readonly models: (
    id: string,
    provider: string | null,
    env?: Readonly<Record<string, string>>,
  ) => Effect.Effect<ModelListing>
  readonly invalidateModels: (id: string) => Effect.Effect<void>
  readonly known: (id: string) => Effect.Effect<ReadonlyArray<Model>>
  readonly listing: (id: string) => Effect.Effect<HarnessListing>
  readonly setVariants: (id: string, known: ReadonlyArray<ModelVariants>) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Harness") {}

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
            path.join(pkg, "dist", "harnesses"),
            path.join(pkg, "harnesses"),
            path.join(pkg, "..", "cli", "dist", "harnesses"),
            path.join(pkg, "..", "..", "..", "harnesses"),
          ],
          (dir) => fs.exists(dir).pipe(Effect.orElseSucceed(() => false)),
        ).pipe(Effect.map((found) => Option.getOrElse(found, () => path.join(pkg, "harnesses"))))

  const layout = Option.getOrUndefined(yield* Effect.serviceOption(Layout))
  const materialize = yield* EmbeddedAssets
  const embedded = layout === undefined ? undefined : materialize(layout.home)?.harnesses
  const plugins = embedded || beside
  let runPath = yield* Config.String("PATH").pipe(Config.withDefault(""))
  const loginShell = yield* LoginShell.shell
  const userHome = yield* Config.String("HOME").pipe(Config.withDefault(""))
  const stablePlugins = layout === undefined || !plugins ? undefined : layout.harnesses

  if (stablePlugins !== undefined && plugins && stablePlugins !== plugins)
    yield* linkStable(fs, path, stablePlugins, plugins)

  const bus = yield* Bus.Service
  const latest = new Map<string, Listed>()

  const listOf = (key: string, before?: Listed) =>
    Effect.gen(function* () {
      const [id, providerName, entries] = decodeModelCacheKey(key)
      const definition = harnesses.find(id)
      const stamp = definition === undefined ? "" : yield* stampOf(definition.binary)

      const models = yield* (
        definition === undefined
          ? Effect.fail(new ListingFailed({ reason: "failed", message: unprovided(id, harnesses.all).message }))
          : listModels(definition, providerName === "" ? null : providerName, {
              PATH: runPath,
              ...Object.fromEntries(entries),
            }).pipe(Effect.provide(pinned))
      ).pipe(Effect.result)

      const now = yield* Clock.currentTimeMillis
      const againAt = now + Duration.toMillis(Result.isSuccess(models) ? MODELS_TTL : FAILED_MODELS_TTL)
      const late = Result.isFailure(models) && models.failure.reason === "timeout"

      const listed: Listed =
        late && before?.stamp === stamp && Result.isSuccess(before.models)
          ? { ...before, againAt }
          : { models, stamp, listedAt: now, againAt }

      if (Result.isFailure(models))
        yield* Effect.logWarning("harness model listing failed", {
          harness: id,
          provider: providerName,
          reason: models.failure.reason,
          message: models.failure.message,
        })

      if (key === modelCacheKey(id, null)) {
        latest.set(id, listed)
        yield* bus.publish(HarnessChanged, { harness: id })
      }

      return listed
    })

  const cached = yield* Cache.makeWith(listOf, {
    capacity: CACHE_CAPACITY,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
  })

  const reportedVariants = new Map<string, ReadonlyArray<ModelVariants>>()

  const withVariants = (model: Model): Model => {
    const known = reportedVariants
      .get(model.harness)
      ?.find(({ providerId, id }) => providerId === model.provider && id === model.model)

    return model.efforts !== undefined || known === undefined
      ? model
      : { ...model, name: known.name || model.name, efforts: known.variants }
  }

  const refreshing = new Map<string, Fiber.Fiber<Listed>>()
  const scope = yield* Effect.scope

  const refresh = (key: string, before?: Listed) =>
    Effect.suspend(() => {
      const running = refreshing.get(key)

      if (running !== undefined) return Effect.succeed(running)

      return Effect.forkIn(
        listOf(key, before).pipe(
          Effect.tap((listed) => Cache.set(cached, key, listed)),
          Effect.ensuring(Effect.sync(() => refreshing.delete(key))),
        ),
        scope,
      ).pipe(Effect.tap((fiber) => Effect.sync(() => refreshing.set(key, fiber))))
    }).pipe(Effect.uninterruptible)

  const plugin = Effect.fn("Harness.plugin")(function* (id: string) {
    const unavailable = (message: string) => new HarnessUnavailable({ harness: id, message })
    const definition = harnesses.find(id)

    if (definition === undefined) return yield* unprovided(id, harnesses.all)
    const integration = definition.integration ?? id

    if (path.isAbsolute(integration)) return integration

    if (!plugins)
      return yield* unavailable(
        "vibest runs from source and has no built harnesses/ directory; run the built vibest (pnpm build)",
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
    const name = definition.configDirEnv
    const configDir = name === undefined ? undefined : yield* loginEnv(name)
    const context = { userHome, pluginDir: yield* stablePlugin(id), configDir }
    const file = definition.file(context)
    const unavailable = (message: string) => new HarnessUnavailable({ harness: id, message: `${file}: ${message}` })
    const present = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))
    const plan = { harness: id, description: definition.description, file }

    if ("link" in definition) {
      const target = yield* fs.readLink(file).pipe(Effect.option, Effect.map(Option.getOrUndefined))

      if (target === context.pluginDir) return undefined

      if (target !== undefined || present)
        return yield* unavailable(
          `something else stands there, and vibest leaves it; move it away, then run vibest harness setup ${id}`,
        )

      return { ...plan, before: null, after: context.pluginDir }
    }

    const before = present
      ? yield* fs.readFileString(file).pipe(Effect.mapError((e) => unavailable(`cannot be read: ${e.message}`)))
      : undefined

    const change = definition.edit(before, context)

    if (change === undefined) return undefined

    if ("reason" in change) return yield* unavailable(change.reason)

    return { ...plan, before: before ?? null, after: change.after }
  })

  const mayExecute = yield* PlatformNode.FileExecutable

  const locateOn = (dirs: string, binary: string) =>
    Effect.gen(function* () {
      for (const dir of dirs.split(":")) {
        if (dir.length === 0) continue
        const candidate = `${dir}/${binary}`
        const info = yield* fs.stat(candidate).pipe(Effect.option)

        if (Option.isSome(info) && info.value.type === "File" && (yield* mayExecute(candidate))) return candidate
      }

      return undefined
    })

  const fileOn = (dirs: string, binary: string) =>
    Effect.flatMap(locateOn(dirs, binary), (found) =>
      found === undefined
        ? Effect.succeed(undefined)
        : fs.realPath(found).pipe(Effect.orElseSucceed((): string | undefined => found)),
    )

  const movedBetween = Effect.fn("Harness.movedBetween")(function* (before: string, now: string, binary: string) {
    for (const name of ["node", binary]) {
      const found = yield* fileOn(now, name)

      if (found !== undefined && found !== (yield* fileOn(before, name))) return true
    }

    return false
  })

  let answered: string | undefined
  let followed: string | undefined
  let asking: Deferred.Deferred<string> | undefined

  const askLoginShell = Effect.suspend(() => {
    if (asking !== undefined) return Deferred.await(asking)
    const deferred = Deferred.makeUnsafe<string>()
    asking = deferred

    return LoginShell.environment(loginShell, { PATH: undefined }).pipe(
      Effect.map((env) => {
        answered = env || answered || ""
        followed ??= loginPath()

        return answered
      }),
      Effect.provide(pinned),
      Effect.onExit((exit) =>
        Effect.sync(() => {
          asking = undefined
        }).pipe(Effect.andThen(Deferred.done(deferred, exit))),
      ),
      Effect.forkIn(scope),
      Effect.andThen(Deferred.await(deferred)),
    )
  })

  const loginPath = () => LoginShell.valueIn(answered ?? "", "PATH")

  const loginEnv = Effect.fn("Harness.loginEnv")((name: string) =>
    Effect.map(answered === undefined ? askLoginShell : Effect.succeed(answered), (env) =>
      LoginShell.valueIn(env, name),
    ),
  )

  const located = (binary: string) => Effect.suspend(() => locateOn(runPath, binary))

  const stampOf = (binary: string) =>
    Effect.gen(function* () {
      const found = yield* located(binary)

      if (found === undefined) return ""
      const info = yield* fs.stat(found).pipe(Effect.option)
      const mtime = Option.isSome(info) ? Option.getOrUndefined(info.value.mtime)?.getTime() : undefined

      return `${found}:${mtime ?? ""}`
    })

  const current = new Map<string, { readonly stamp: string; readonly version: string }>()

  const versionOn = (dirs: string, binary: string) =>
    Host.capture(binary, ["--version"], {
      stdin: "ignore",
      cwd: userHome,
      env: { HOME: userHome, PATH: dirs },
      extendEnv: true,
      timeout: VERSION_TIMEOUT,
    }).pipe(
      Effect.provide(pinned),
      Effect.map((ran) => (ran === undefined ? UNKNOWN_VERSION : checked(ran))),
      Effect.orElseSucceed(() => UNKNOWN_VERSION),
    )

  const versions = yield* Cache.makeWith((binary: string) => versionOn(runPath, binary), {
    capacity: CACHE_CAPACITY,
    timeToLive: () => Duration.zero,
  })

  const isGood = ({ version }: HarnessDefinition, found: Checked) =>
    found.onPath && !found.fails && !isOutdated(found.version, version?.min)

  const installed = Effect.fn("Harness.installed")(function* ({ id, binary, version: declared }: HarnessDefinition) {
    const stamp = yield* stampOf(binary)

    if (stamp === "") return MISSING
    const known = current.get(id)

    if (known?.stamp === stamp) return { onPath: true, version: known.version, fails: false }
    current.delete(id)
    const found = yield* Cache.get(versions, stamp.slice(0, stamp.lastIndexOf(":")))
    const { version } = found

    if (version !== undefined && !isOutdated(version, declared?.min)) current.set(id, { stamp, version })

    return found
  })

  const isGoodOn = Effect.fn("Harness.isGoodOn")(function* (dirs: string, definition: HarnessDefinition) {
    const found = yield* locateOn(dirs, definition.binary)

    return found !== undefined && isGood(definition, yield* versionOn(dirs, found))
  })

  const othersStayGoodOn = Effect.fn("Harness.othersStayGoodOn")(function* (dirs: string, { id }: HarnessDefinition) {
    for (const other of harnesses.all)
      if (other.id !== id && isGood(other, yield* installed(other)) && !(yield* isGoodOn(dirs, other))) return false

    return true
  })

  const nodeIsTooOldOn = Effect.fn("Harness.nodeIsTooOldOn")(function* (dirs: string, { version }: HarnessDefinition) {
    if (version?.node === undefined) return false
    const node = yield* locateOn(dirs, "node")

    return node !== undefined && isOutdated((yield* Cache.get(versions, node)).version, version.node)
  })

  const needsNodeOf = Effect.fn("Harness.needsNodeOf")(function* (dirs: string, definition: HarnessDefinition) {
    return (
      !current.has(definition.id) &&
      (yield* nodeIsTooOldOn(runPath, definition)) &&
      !(yield* nodeIsTooOldOn(dirs, definition))
    )
  })

  const isBetterOn = Effect.fn("Harness.isBetterOn")(function* (dirs: string, definition: HarnessDefinition) {
    return (
      (yield* movedBetween(runPath, dirs, definition.binary)) &&
      ((yield* isGoodOn(dirs, definition)) || (yield* needsNodeOf(dirs, definition))) &&
      (yield* othersStayGoodOn(dirs, definition))
    )
  })

  const startPath = runPath
  let first = ""
  let last = ""
  const joined = (login: string) => LoginShell.widen(login, LoginShell.widen(startPath, last))

  const takeLoginPath = Effect.fn("Harness.takeLoginPath")(function* (definition: HarnessDefinition) {
    const login = loginPath()

    if (login === undefined) return false

    if (yield* isBetterOn(joined(login), definition)) {
      first = login
      followed = login
      runPath = joined(first)

      return true
    }

    if ((yield* located(definition.binary)) !== undefined || (yield* locateOn(login, definition.binary)) === undefined)
      return false
    last = login
    runPath = joined(first)

    return true
  })

  const orOnLoginPath = Effect.fn("Harness.orOnLoginPath")(function* (definition: HarnessDefinition, found: Checked) {
    return isGood(definition, found) || !(yield* takeLoginPath(definition)) ? found : yield* installed(definition)
  })

  const check = Effect.fn("Harness.check")(function* (id: string) {
    const definition = harnesses.find(id)

    return definition === undefined ? MISSING : yield* orOnLoginPath(definition, yield* installed(definition))
  })

  const lookUp = Effect.fn("Harness.lookUp")(function* (id: string) {
    const definition = harnesses.find(id)
    const found = yield* check(id)

    if (definition === undefined || isGood(definition, found)) return found
    yield* askLoginShell

    return yield* orOnLoginPath(definition, found)
  })

  const followLoginShell = Effect.fn("Harness.followLoginShell")(function* (id: string) {
    const definition = harnesses.find(id)
    yield* askLoginShell
    const now = loginPath()

    if (definition === undefined || followed === undefined || now === undefined) return

    if (yield* movedBetween(followed, now, definition.binary)) yield* takeLoginPath(definition)
  })

  const upgrade = Effect.fn("Harness.upgrade")(function* (id: string, status: HarnessStatus) {
    const definition = harnesses.find(id)

    if (definition === undefined) return undefined
    const found = yield* located(definition.binary)

    if (found === undefined) return undefined
    const real = yield* fs.realPath(found).pipe(Effect.orElseSucceed(() => found))

    if (status.type === "outdated" && real.includes("/node_modules/") && (yield* nodeIsTooOldOn(runPath, definition))) {
      const kept: HarnessUpgradePlan = { type: "unknown", path: real, fix: status.message }

      return kept
    }

    return yield* upgradePlan({
      located: found,
      real,
      selfUpdate: definition.selfUpdate,
      home: layout?.home ?? userHome,
      path: runPath,
      exists: (file) => fs.exists(file).pipe(Effect.orElseSucceed(() => false)),
    })
  })

  const lastStatus = new Map<string, HarnessStatus["type"]>()

  const seen = Effect.fn("Harness.seen")(function* (id: string, status: HarnessStatus) {
    const before = lastStatus.get(id)
    lastStatus.set(id, status.type)

    if (before !== undefined && before !== status.type) yield* bus.publish(HarnessChanged, { harness: id })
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
      const setupOf = harnesses.find(id)?.setup

      const write =
        setupOf !== undefined && "link" in setupOf
          ? Effect.andThen(
              fs.makeDirectory(path.dirname(plan.file), { recursive: true }),
              fs.symlink(plan.after, plan.file),
            )
          : writeAtomic(fs, path, kept?.path ?? plan.file, plan.after, kept?.mode)

      yield* write.pipe(
        Effect.mapError(
          (e) => new HarnessUnavailable({ harness: id, message: `${plan.file} was not written: ${e.message}` }),
        ),
      )
      lastStatus.delete(id)
      yield* bus.publish(HarnessChanged, { harness: id })
    }),
    available: Effect.fn("Harness.available")(function* (id) {
      const definition = harnesses.find(id)

      if (definition === undefined) return false

      if ((yield* located(definition.binary)) === undefined) yield* takeLoginPath(definition)

      return (yield* located(definition.binary)) !== undefined
    }),
    lookUp,
    path: Effect.sync(() => runPath),
    followLoginShell: (id) => Effect.forkIn(followLoginShell(id), scope),
    loginEnv,
    check,
    upgrade,
    seen,
    plugin,
    models: Effect.fn("Harness.models")(function* (id, provider, env) {
      const key = modelCacheKey(id, provider, env)
      const definition = harnesses.find(id)
      const stamp = definition === undefined ? "" : yield* stampOf(definition.binary)
      const cachedListing = yield* Cache.get(cached, key)
      const due = (yield* Clock.currentTimeMillis) >= cachedListing.againAt
      const usable = cachedListing.stamp === stamp && !(due && Result.isFailure(cachedListing.models))
      const listed = usable ? cachedListing : yield* Fiber.join(yield* refresh(key))

      if (usable && due) yield* refresh(key, cachedListing)

      return {
        models: Result.getOrElse(listed.models, () => []).map(withVariants),
        failure: Result.isFailure(listed.models) ? listed.models.failure : null,
        listedAt: listed.listedAt,
      }
    }),
    invalidateModels: Effect.fn("Harness.invalidateModels")(function* (id) {
      const keys = [...(yield* Cache.keys(cached))]

      for (const key of keys) if (decodeModelCacheKey(key)[0] === id) yield* Cache.invalidate(cached, key)
      yield* bus.publish(HarnessChanged, { harness: id })
    }),
    known: (id) =>
      Effect.sync(() => {
        const listed = latest.get(id)

        return listed === undefined ? [] : Result.getOrElse(listed.models, () => [])
      }),
    listing: Effect.fn("Harness.listing")(function* (id) {
      const definition = harnesses.find(id)
      const known = latest.get(id)

      if (definition === undefined || known === undefined) return { type: "pending" } as const
      const stamp = yield* stampOf(definition.binary)

      if (known.stamp !== stamp) {
        const key = modelCacheKey(id, null)

        if (!refreshing.has(key)) {
          yield* refresh(key)
          yield* bus.publish(HarnessChanged, { harness: id })
        }

        return { type: "pending" } as const
      }

      return Result.isSuccess(known.models)
        ? ({ type: "listed", listedAt: known.listedAt } as const)
        : ({
            type: "failed",
            reason: known.models.failure.reason,
            message: known.models.failure.message,
            listedAt: known.listedAt,
            retryAt: known.listedAt + Duration.toMillis(FAILED_MODELS_TTL),
          } as const)
    }),
    setVariants: Effect.fn("Harness.setVariants")(function* (id, known) {
      if (Equal.equals(reportedVariants.get(id), known)) return
      reportedVariants.set(id, known)
      yield* bus.publish(HarnessChanged, { harness: id })
    }),
  })
})

const linkStable = (fs: FileSystem.FileSystem, path: Path.Path, link: string, target: string) =>
  Effect.gen(function* () {
    const current = yield* fs.readLink(link).pipe(Effect.option)

    if (Option.isSome(current) && current.value === target) return

    const staged = path.join(
      path.dirname(link),
      `.plugins.${(yield* Clock.currentTimeMillis).toString(36)}.${(yield* Random.next).toString(36).slice(2, 10)}`,
    )

    yield* fs.makeDirectory(path.dirname(link), { recursive: true })
    yield* fs.symlink(target, staged)
    yield* fs.rename(staged, link).pipe(Effect.onError(() => fs.remove(staged, { force: true }).pipe(Effect.ignore)))
  }).pipe(Effect.catch((cause) => Effect.logWarning("harness plugins link not updated", { link, target, cause })))

export const layer = Layer.effect(Service, make)

const currentStatus = Effect.fn("Harness.currentStatus")(function* (
  definition: HarnessDefinition,
  { onPath, version: installed, fails }: Checked,
) {
  const harness = yield* Service
  const { id, binary } = definition

  if (!onPath) {
    const missing: HarnessStatus = { type: "missing", message: `${binary} is not on PATH` }

    return missing
  }

  const declared = definition.version

  if (declared !== undefined && installed !== undefined && isOutdated(installed, declared.min)) {
    const outdated: HarnessStatus = {
      type: "outdated",
      message: tooOld(id, installed, declared),
      update: upgradeArgv(id),
    }

    return outdated
  }

  if (fails) {
    const broken: HarnessStatus = { type: "outdated", message: doesNotStart(definition), update: upgradeArgv(id) }

    return broken
  }

  const plugin = yield* harness.plugin(id).pipe(Effect.flip, Effect.option)

  if (Option.isSome(plugin)) {
    const missingPlugin: HarnessStatus = { type: "plugin", message: plugin.value.message }

    return missingPlugin
  }

  const pending = yield* harness.setup(id).pipe(
    Effect.map((plan) =>
      plan === undefined
        ? undefined
        : `not set up: ${plan.description}. Run vibest harness setup ${id} to review and apply the change to ${plan.file}`,
    ),
    Effect.catchTag("HarnessUnavailable", (e) => Effect.succeed(e.message)),
  )

  const status: HarnessStatus =
    pending === undefined ? { type: "available" } : { type: "setup", message: pending, setup: setupArgv(id) }

  return status
})

const statusOf = (definition: HarnessDefinition, found: Checked) =>
  Effect.tap(currentStatus(definition, found), (status) =>
    Effect.flatMap(Service, (harness) => harness.seen(definition.id, status)),
  )

const definitionOf = (id: string) => Effect.flatMap(Harnesses.Service, (harnesses) => harnesses.get(id))

export const startable = Effect.fn("Harness.startable")(function* (id: string, provider: string | null) {
  const definition = yield* definitionOf(id)
  const providerError = definition.checkProvider?.(provider)

  if (providerError) return yield* new HarnessUnavailable({ harness: id, message: providerError })
  const harness = yield* Service
  const status = yield* statusOf(definition, yield* harness.lookUp(id))

  if (status.type !== "available")
    return yield* new HarnessUnavailable({ harness: id, message: status.message, status })
})

const infoOf = Effect.fn("Harness.infoOf")(function* (definition: HarnessDefinition, installed: Checked) {
  const harness = yield* Service
  const status = yield* statusOf(definition, installed)
  const upgrade = installed.onPath ? yield* harness.upgrade(definition.id, status) : undefined

  const info: HarnessInfo = {
    harnessId: definition.id,
    binary: definition.binary,
    ...(installed.version !== undefined && { version: installed.version }),
    ...(definition.version !== undefined && { minVersion: definition.version.min }),
    status,
    listing: yield* harness.listing(definition.id),
    ...(upgrade !== undefined && { upgrade }),
    switchModel: definition.switchModel ?? null,
    editMessages: definition.editMessages === true,
  }

  return info
})

const found = (id: string) =>
  Effect.flatMap(Harnesses.Service, (harnesses) => {
    const definition = harnesses.find(id)

    return definition === undefined
      ? Effect.fail(
          new HarnessNotFound({
            harness: id,
            known: harnesses.all.map((loaded) => loaded.id),
            message: unprovided(id, harnesses.all).message,
          }),
        )
      : Effect.succeed(definition)
  })

export const harnessList = Effect.gen(function* () {
  const harness = yield* Service
  const harnesses = yield* Harnesses.Service

  return yield* Effect.forEach(
    harnesses.all,
    (definition) => Effect.flatMap(harness.check(definition.id), (installed) => infoOf(definition, installed)),
    { concurrency: "unbounded" },
  )
})

export const harnessGet = Effect.fn("Harness.harnessGet")(function* (id: string) {
  const definition = yield* found(id)
  const installed = yield* Effect.flatMap(Service, (harness) => harness.lookUp(id))

  return yield* infoOf(definition, installed)
})

export const harnessModels = Effect.fn("Harness.harnessModels")(function* (id: string, provider: string | null) {
  const providerError = (yield* found(id)).checkProvider?.(provider)

  if (providerError) return yield* new InvalidRequest({ message: providerError, kind: "Query", field: "provider" })
  yield* startable(id, provider)
  const { models, failure, listedAt } = yield* Effect.flatMap(Service, (harness) => harness.models(id, provider))

  if (failure !== null) {
    const retryAt = listedAt + Duration.toMillis(FAILED_MODELS_TTL)

    return yield* new HarnessListingFailed({
      harness: id,
      reason: failure.reason,
      message: `${failure.message}; vibest lists it again on the first request after ${new Date(retryAt).toISOString()}`,
      listedAt,
      retryAt,
    })
  }

  return models.map((m): HarnessModel => ({
    modelId: m.model,
    name: m.name,
    default: m.default,
    ...(m.provider !== null && { provider: m.provider }),
    ...(m.efforts !== undefined && { variants: m.efforts.map((id) => ({ id })) }),
  }))
})

export const preflight = Effect.fn("Harness.preflight")(function* (
  id: string,
  provider: string | null,
  model: string | null,
  env?: Readonly<Record<string, string>>,
) {
  yield* startable(id, provider)
  const { models, failure } = yield* Effect.flatMap(Service, (harness) => harness.models(id, provider, env))
  const unavailable = (message: string) => new HarnessUnavailable({ harness: id, message })

  if (failure !== null) return yield* unavailable(`${id} model discovery failed: ${failure.message}`)

  if (model !== null && models.length > 0 && !models.some((m) => m.model === model)) {
    const choices = models.map((m) => (m.provider ? `${m.provider}/${m.model}` : m.model)).join(", ")

    return yield* unavailable(
      `${id} does not list model "${model}"${provider ? ` for provider "${provider}"` : ""}; choose one of: ${choices}`,
    )
  }

  return models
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

export const warmUp = Effect.gen(function* () {
  const harness = yield* Service
  yield* harness.loginEnv("PATH")
  const rows = yield* harnessList

  yield* Effect.forEach(
    rows.filter((r) => r.status.type === "available"),
    (r) => harness.models(r.harnessId, null),
    { concurrency: 2, discard: true },
  )
})

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Harnesses.node,
    PlatformNode.childProcessSpawner,
    PlatformNode.fileSystem,
    PlatformNode.fileExecutable,
    PlatformNode.path,
  ],
})
