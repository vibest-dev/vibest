import type { Plugin as PromisePlugin } from "@vibest/plugin"
import type { Plugin as EffectPlugin } from "@vibest/plugin/builtin"
import { ConfigFile } from "@vibest/schema/config-file"
import { messageOf } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, FileSystem, Option, Path, Predicate, Result, Schema, type Stream } from "effect"
import { Digest } from "effect/crypto"

export class PluginLoader extends Context.Service<
  PluginLoader,
  {
    readonly prepare: Effect.Effect<void>
    readonly parseJsonc: (text: string) => Schema.Json
    readonly graph: (entry: string) => {
      readonly files: ReadonlyArray<string>
      readonly unresolved: ReadonlyArray<string>
    }
    readonly load: (entry: string, files: ReadonlyArray<string>) => Promise<object>
    readonly builtin: (file: string) => boolean
    readonly rejections: Stream.Stream<unknown>
    readonly watch: (directory: string, changed: (name: string) => void, failed: (error: Error) => void) => () => void
  }
>()("vibest/PluginLoader") {}

export const pluginLoaderNode = LayerNode.unbound(PluginLoader)

export class InvalidPluginPath extends Schema.TaggedError<InvalidPluginPath>()("InvalidPluginPath", {
  target: Schema.String,
}) {}

export interface Candidate {
  readonly source: string
  readonly revision: string
  readonly options: Schema.JsonObject
  readonly plugin: AnyPlugin | { readonly error: string }
  readonly optional?: boolean
  readonly revise?: Effect.Effect<{ readonly revision: string; readonly plugin: AnyPlugin }>
}

export const keyOf = (c: Candidate) =>
  JSON.stringify(["error" in c.plugin ? c.source : c.plugin.id, c.revision, c.options])

export interface Watched {
  readonly paths: ReadonlySet<string>
  readonly listings: ReadonlySet<string>
}

interface Collected {
  readonly paths: Set<string>
  readonly listings: Set<string>
}

const PluginConfig = Schema.Struct({ plugins: ConfigFile.fields.plugins, concurrency: ConfigFile.fields.concurrency })

type PluginConfig = typeof PluginConfig.Type

const PackageManifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, exports: Schema.Json }))

export type AnyPlugin = EffectPlugin.Plugin | PromisePlugin.Plugin

const isPlugin = (u: unknown): u is AnyPlugin =>
  Predicate.isObjectOrArray(u) &&
  Predicate.hasProperty(u, "id") &&
  Predicate.isString(u.id) &&
  ((Predicate.hasProperty(u, "effect") && Predicate.isFunction(u.effect)) ||
    (Predicate.hasProperty(u, "setup") && Predicate.isFunction(u.setup)))

const publicPlugin = (plugin: AnyPlugin): PromisePlugin.Plugin | { readonly error: string } =>
  "setup" in plugin
    ? { id: plugin.id, setup: (context) => plugin.setup(context) }
    : { error: "must export default Plugin.define({ id, setup }) from @vibest/plugin" }

const PluginModule = Schema.Struct({
  default: Schema.declare(isPlugin),
})

const EXPORT_CONDITIONS = new Set(["bun", "import", "default"])

const isJsonObject = (value: Schema.Json): value is Schema.JsonObject => Predicate.isObject(value)

const exportTarget = (value: Schema.Json): string | undefined => {
  if (Predicate.isString(value)) return value

  if (!isJsonObject(value)) return undefined

  for (const [condition, target] of Object.entries(value)) {
    const found = EXPORT_CONDITIONS.has(condition) ? exportTarget(target) : undefined

    if (found !== undefined) return found
  }

  return undefined
}

const conditionTarget = (exports: Schema.JsonObject, key: string) => {
  const target = exports[key]

  return target === undefined ? undefined : exportTarget(target)
}

const exportedEntries = (exports: Schema.Json) =>
  (isJsonObject(exports) && Object.keys(exports).some((key) => key.startsWith("."))
    ? [conditionTarget(exports, "./server"), conditionTarget(exports, ".")]
    : [exportTarget(exports)]
  ).filter((entry) => entry !== undefined)

const CONVENTIONAL_ENTRIES = ["server", "index"].flatMap((name) =>
  [".ts", ".js", ".mts", ".mjs"].map((ext) => name + ext),
)

export type Operation =
  | { readonly type: "add"; readonly target: string; readonly options: Schema.JsonObject }
  | { readonly type: "remove"; readonly target: string }

const SOURCE = /\.[cm]?[jt]s$/

const contains = (relative: string) =>
  relative === "" || (!relative.startsWith("/") && relative !== ".." && !relative.startsWith("../"))

const isLocal = (target: string) =>
  target.startsWith("/") || target.startsWith("./") || target.startsWith("../") || target.startsWith("file://")

export const pluginEntries = (names: ReadonlyArray<string>) =>
  names.filter((n) => n !== "node_modules" && !n.startsWith(".") && !n.endsWith(".d.ts")).sort()

type Graph = ReturnType<PluginLoader["Service"]["graph"]>

type Imported = {
  readonly real: string
  readonly graph: Graph
  readonly revision: string
  readonly plugin: Candidate["plugin"]
}

export const openSources = Effect.fnUntraced(function* (timeout: Duration.Input) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const digest = yield* Digest.Digest
  const layout = yield* Layout
  const loader = yield* PluginLoader
  const imported = new Map<string, Imported>()
  let lastConfig: PluginConfig = { plugins: [] }
  let warnedConfiguredRuntime = false

  const sha = (bytes: Uint8Array) => digest.digestHex(Digest.sha256, bytes)
  const utf8 = (s: string) => new TextEncoder().encode(s)

  const isDirectory = (target: string) =>
    fs.stat(target).pipe(
      Effect.map((i) => i.type === "Directory"),
      Effect.orElseSucceed(() => false),
    )

  const revisionOf = (graph: Graph, base: string) =>
    Effect.forEach(
      [...graph.files.map((f) => [f, false] as const), ...graph.unresolved.map((d) => [d, true] as const)],
      ([target, listing]) =>
        (listing
          ? fs.readDirectory(target).pipe(Effect.flatMap((names) => sha(utf8([...names].sort().join("\n")))))
          : fs.readFile(target).pipe(Effect.flatMap(sha))
        ).pipe(
          Effect.orElseSucceed(() => "missing"),
          Effect.map((digest) => `${path.relative(base, target)}\0${digest}`),
        ),
    ).pipe(
      Effect.flatMap((lines) => sha(utf8(lines.join("\n")))),
      Effect.map((hex) => hex.slice(0, 12)),
    )

  const entryCandidates = (target: string) =>
    fs.readFileString(path.join(target, "package.json")).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(PackageManifest)),
      Effect.map(({ exports }) => exportedEntries(exports)),
      Effect.orElseSucceed(() => CONVENTIONAL_ENTRIES),
      Effect.map((entries) => entries.map((entry) => path.resolve(target, entry))),
    )

  const entry = Effect.fn(function* (target: string, paths: Set<string>) {
    if (!(yield* isDirectory(target))) return target
    const candidates = yield* entryCandidates(target)

    for (const file of candidates) paths.add(file)
    const root = yield* canonical(target)

    for (const file of candidates) {
      if (!(yield* fs.exists(file))) continue

      return contains(path.relative(root, yield* canonical(file))) ? file : null
    }

    return undefined
  })

  const canonical = (file: string) =>
    fs.realPath(file).pipe(
      Effect.catch(() => fs.readLink(file).pipe(Effect.map((target) => path.resolve(path.dirname(file), target)))),
      Effect.orElseSucceed(() => file),
    )

  const importEntry = Effect.fn(function* (file: string) {
    const previous = imported.get(file)
    const real = yield* canonical(file)

    if (
      previous !== undefined &&
      previous.real === real &&
      (yield* revisionOf(previous.graph, path.dirname(real))) === previous.revision
    )
      return previous

    const graph = yield* Effect.try(() => loader.graph(real)).pipe(
      Effect.orElseSucceed((): Graph => ({ files: [real], unresolved: [] })),
    )

    const revision = yield* revisionOf(graph, path.dirname(real))
    const forget = [...new Set([...graph.files, ...(previous?.graph.files ?? [])])]

    const module = yield* Effect.tryPromise({
      try: () => loader.load(real, forget),
      catch: (e) => `import failed: ${messageOf(e)}`,
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () => Effect.fail(`import timed out after ${Duration.format(Duration.fromInputUnsafe(timeout))}`),
      }),
      Effect.flatMap((m) =>
        Schema.decodeUnknownEffect(PluginModule)(m).pipe(
          Effect.mapError(() => "must export default Plugin.define({ id, setup }) from @vibest/plugin"),
        ),
      ),
      Effect.result,
    )

    const result: Imported = {
      real,
      graph,
      revision,
      plugin: Result.isFailure(module)
        ? { error: module.failure }
        : loader.builtin(real)
          ? module.success.default
          : publicPlugin(module.success.default),
    }

    imported.set(file, result)

    return result
  })

  const load = ({ target, options }: Extract<Operation, { readonly type: "add" }>, { paths, listings }: Collected) =>
    Effect.gen(function* () {
      const failed = (error: string, revision = "-"): Candidate => ({
        source: target,
        revision,
        options,
        plugin: { error },
      })

      if (!isLocal(target)) return failed("npm plugins are not supported yet")
      const file = yield* entry(target, paths).pipe(Effect.orElseSucceed(() => undefined))

      if (file !== target) listings.add(target)

      if (file === null) return undefined

      if (file === undefined) {
        yield* Effect.logWarning(`plugin ${target} has no package.json exports, server.* or index.* entry; skipped`)

        return undefined
      }

      const { graph, revision, plugin } = yield* importEntry(file)
      paths.add(file)

      for (const f of graph.files) paths.add(f)

      for (const d of graph.unresolved) listings.add(d)

      return "error" in plugin
        ? { ...failed(plugin.error, revision), source: file }
        : ({ source: file, revision, options, plugin } satisfies Candidate)
    }).pipe(
      Effect.orElseSucceed((): Candidate | undefined => ({
        source: target,
        revision: "-",
        options,
        plugin: { error: "unreadable" },
      })),
    )

  const readConfig = Effect.gen(function* () {
    const text = yield* fs.readFileString(layout.config).pipe(Effect.option)

    if (Option.isNone(text)) return (lastConfig = { plugins: [] })

    return yield* Effect.try(() => loader.parseJsonc(text.value)).pipe(
      Effect.tap((raw) =>
        Effect.gen(function* () {
          const configured = isJsonObject(raw) && raw.runtime !== undefined

          if (!configured || warnedConfiguredRuntime) return
          warnedConfiguredRuntime = true
          yield* Effect.logWarning(
            `${layout.config}: "runtime" is ignored; run vibest in the runtime's terminal, pass --runtime, or set "defaultRuntime" with vibest onboard`,
          )
        }),
      ),
      Effect.flatMap(Schema.decodeUnknownEffect(PluginConfig)),
      Effect.tap((config) => Effect.sync(() => (lastConfig = config))),
      Effect.tapError((e) =>
        Effect.logWarning(`${layout.config} ignored, keeping its last valid plugins: ${messageOf(e)}`),
      ),
      Effect.orElseSucceed(() => lastConfig),
    )
  })

  const operations = Effect.gen(function* () {
    const config = yield* readConfig
    const paths = new Set([layout.config, layout.plugins])
    const listings = new Set([layout.plugins])
    const listed = yield* fs.readDirectory(layout.plugins).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))
    const discovered: Array<Operation> = []

    for (const name of pluginEntries(listed)) {
      const target = path.join(layout.plugins, name)

      if (!SOURCE.test(name) && !(yield* isDirectory(target))) continue
      discovered.push({ type: "add", target, options: {} })
    }

    const configured: Array<Operation> = []

    for (const raw of config.plugins ?? []) {
      const { target, options } = Predicate.isString(raw)
        ? { target: raw, options: {} }
        : { target: raw.package, options: raw.options ?? {} }

      if (target.startsWith("-")) {
        configured.push({ type: "remove", target: target.slice(1) })
        continue
      }

      if (!isLocal(target)) {
        configured.push({ type: "add", target, options })
        continue
      }

      const resolved = target.startsWith("file://")
        ? yield* Effect.try(() => new URL(target)).pipe(
            Effect.flatMap(path.fromFileUrl),
            Effect.mapError(() => new InvalidPluginPath({ target })),
          )
        : path.resolve(layout.home, target)

      paths.add(resolved)
      configured.push({ type: "add", target: resolved, options })
    }

    return {
      concurrency: config.concurrency,
      operations: [...discovered, ...configured],
      watched: { paths, listings } satisfies Collected,
    }
  })

  const retain = (paths: ReadonlySet<string>) =>
    Effect.sync(() => {
      for (const file of imported.keys()) if (!paths.has(file)) imported.delete(file)
    })

  return { operations, load, retain }
})

export const openWatcher = (changed: (path: string) => void) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const loader = yield* PluginLoader
    const services = yield* Effect.context<never>()
    const running = new Map<string, () => void>()
    let current: Watched = { paths: new Set(), listings: new Set() }
    yield* Effect.addFinalizer(() => Effect.sync(() => running.forEach((close) => close())))

    const isDirectory = (dir: string) =>
      fs.stat(dir).pipe(
        Effect.map((info) => info.type === "Directory"),
        Effect.orElseSucceed(() => false),
      )

    const update = Effect.fn(function* (watched: Watched) {
      const wanted = new Set<string>()
      const paths = new Set<string>()

      const watchFor = Effect.fnUntraced(function* (target: string) {
        let name = target
        let found = yield* isDirectory(path.dirname(name))

        while (!found && path.dirname(name) !== name) {
          name = path.dirname(name)
          found = yield* isDirectory(path.dirname(name))
        }

        paths.add(name)

        if (found) wanted.add(path.dirname(name))
      })

      for (const p of watched.paths) yield* watchFor(p)
      const listings = new Set<string>()

      for (const dir of watched.listings) {
        if (!(yield* isDirectory(dir))) {
          yield* watchFor(dir)
          continue
        }

        listings.add(dir)
        wanted.add(dir)
      }

      current = { paths, listings }

      let rewatched = false

      for (const dir of wanted) {
        if (running.has(dir)) continue

        const watching = yield* Effect.try(() =>
          loader.watch(
            dir,
            (name) => {
              const file = path.join(dir, name)

              if (name === "" || current.listings.has(dir) || current.paths.has(file)) changed(file)
            },
            (e) => {
              running.delete(dir)
              Effect.runFork(
                Effect.logWarning(`plugin watch of ${dir} failed: ${messageOf(e)}`).pipe(Effect.provide(services)),
              )
            },
          ),
        ).pipe(
          Effect.tapError((e) => Effect.logWarning(`cannot watch ${dir} for plugin changes: ${messageOf(e)}`)),
          Effect.option,
        )

        if (Option.isNone(watching)) continue
        running.set(dir, watching.value)
        rewatched = true
      }

      return rewatched
    })

    return { update }
  })
