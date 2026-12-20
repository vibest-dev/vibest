import fs from "node:fs"
import module from "node:module"
import os from "node:os"
import path from "node:path"
import url from "node:url"
import vm from "node:vm"

import { Cause, Effect, Predicate, Queue, Stream } from "effect"

const SCANNED = /\.[cm]?[jt]sx?$/
const LOCAL = /^(\.{1,2}\/|\/|file:\/\/)/

const resolveLocal = (specifier: string, dir: string): { readonly file: string } | { readonly missing: string } => {
  const target = specifier.startsWith("file://") ? url.fileURLToPath(specifier) : specifier

  try {
    return { file: Bun.resolveSync(target, dir) }
  } catch {
    return { missing: path.resolve(dir, target) }
  }
}

const forgetCachedLookups = (directory: string) => {
  try {
    Bun.resolveSync(path.join(directory, ".vibest-forget"), directory)
  } catch {
    return
  }
}

export const packageName = (specifier: string) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/")

const home = os.homedir()

const installRoots = (directory: string): ReadonlyArray<string> => {
  const parent = path.dirname(directory)

  if (parent === directory) return []

  if (directory === home || fs.existsSync(path.join(directory, "package.json"))) return [directory]

  return [directory, ...installRoots(parent)]
}

const installedFolders = (specifier: string, directory: string) =>
  installRoots(directory).map((dir) => ({ dir, folder: path.join(dir, "node_modules", packageName(specifier)) }))

const resolves = (specifier: string, directory: string) => {
  try {
    Bun.resolveSync(specifier, directory)

    return true
  } catch {
    return false
  }
}

const loader = (file: string) =>
  file.endsWith("x") ? (file.endsWith("tsx") ? "tsx" : "jsx") : /\.[cm]?ts$/.test(file) ? "ts" : "js"

export const graph = (entry: string, provided: ReadonlySet<string>) => {
  const files = new Set<string>()
  const unresolved = new Set<string>()

  const visitPackage = (specifier: string, directory: string) => {
    const folders = installedFolders(specifier, directory)
    const installed = folders.find(({ folder }) => fs.existsSync(folder))

    if (installed === undefined) {
      for (const { folder } of folders) unresolved.add(folder)

      return
    }

    for (const dir of [installed.dir, installed.folder]) forgetCachedLookups(dir)

    if (!resolves(specifier, directory)) unresolved.add(installed.folder)
  }

  const visit = (file: string) => {
    if (files.has(file) || (file !== entry && file.split(path.sep).includes("node_modules"))) return
    files.add(file)

    if (!SCANNED.test(file)) return
    let imports: ReadonlyArray<{ readonly path: string }> = []

    try {
      imports = new Bun.Transpiler({ loader: loader(file), target: "bun" }).scan(fs.readFileSync(file, "utf8")).imports
    } catch {
      return
    }

    for (const item of imports) {
      if (!LOCAL.test(item.path)) {
        if (!module.isBuiltin(item.path) && !provided.has(packageName(item.path)))
          visitPackage(item.path, path.dirname(file))
        continue
      }

      const resolved = resolveLocal(item.path, path.dirname(file))

      if ("file" in resolved) visit(resolved.file)
      else unresolved.add(path.dirname(resolved.missing))
    }
  }

  visit(entry)

  return { files: [...files], unresolved: [...unresolved] }
}

const AWAIT_OUTSIDE_ASYNC =
  /"await" can only be used inside an "async" function|Top-level await is currently not supported with the "cjs" output format/

const PROVIDED = new Set(["effect", "@vibest/plugin"])

const buildFailure = (logs: ReadonlyArray<BuildMessage | ResolveMessage>) =>
  logs
    .map((log) => {
      const shown = Bun.inspect(log, { colors: false })

      return AWAIT_OUTSIDE_ASYNC.test(log.message)
        ? `await outside an async function: a plugin has no top-level await (move it into effect or setup), and a function that awaits must be async\n${shown}`
        : shown
    })
    .join("\n")

const BUNDLER_TO_ESM = "var __toESM = (mod, isNodeMode, target) => {"

const unwrapEsModulesFromBundlerPrologue = (code: string) => {
  const body = code.indexOf("\n// ")
  const prologue = body === -1 ? code : code.slice(0, body)

  const patched = prologue.replace(
    BUNDLER_TO_ESM,
    "var __toESM = (mod, _isNodeMode, target) => {\n  var isNodeMode = false;",
  )

  return body === -1 ? patched : patched + code.slice(body)
}

const buildCommonJs = (file: string) =>
  Bun.build({ entrypoints: [file], format: "cjs", target: "bun", external: ["*"], throw: false })

const checkBundlerToEsm = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-plugin-to-esm-"))

  try {
    const fixture = path.join(dir, "default-import.mts")
    fs.writeFileSync(fixture, 'import value from "dependency"\nexport default value\n')
    const built = await buildCommonJs(fixture)
    const code = built.success ? await built.outputs[0]?.text() : undefined

    if (code?.includes(BUNDLER_TO_ESM) !== true)
      throw new Error(
        `Bun's CommonJS build of a default import no longer declares ${BUNDLER_TO_ESM}; plugin default imports would take the whole module. Update unwrapEsModulesFromBundlerPrologue for this Bun version`,
      )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const compile = async (file: string, importer: (specifier: string) => Promise<object>) => {
  const built = await buildCommonJs(file)
  const output = built.outputs[0]

  if (!built.success || output === undefined) throw new Error(buildFailure(built.logs))

  const script: vm.Script = Reflect.construct(vm.Script, [
    unwrapEsModulesFromBundlerPrologue((await output.text()).replace(/^\/\/ @bun[^\n]*\n/, "")),
    { filename: file, importModuleDynamically: importer },
  ])

  const run: object = script.runInThisContext()

  if (!Predicate.isFunction(run)) throw new Error(`${file} did not build to a CommonJS function`)

  return run
}

const refused = (id: string) =>
  new Error(
    `Cannot find package '${packageName(id)}' for '${id}': vibestd provides @vibest/plugin, effect and effect/<Module>`,
  )

export const evaluate = async (entry: string, provided: ReadonlyMap<string, object>): Promise<object> => {
  await checkBundlerToEsm()
  const nativeRequire = module.createRequire(entry)
  const packages = new Set([...provided.keys()].map(packageName))
  const compiled = new Map<string, Function>()
  const instances = new Map<string, { exports: object }>()
  const namespaces = new Map<string, object>()
  const own = (file: string) => path.isAbsolute(file) && !file.split(path.sep).includes("node_modules")
  const code = (file: string) => own(file) && SCANNED.test(file)
  const local = (file: string) => code(file) || (own(file) && file.endsWith(".json"))

  const resolve = (id: string, dir: string) => {
    if (provided.has(id) || module.isBuiltin(id)) return id

    if (PROVIDED.has(packageName(id))) throw refused(id)

    return Bun.resolveSync(id.startsWith("file://") ? url.fileURLToPath(id) : id, dir)
  }

  const compileGraph = async (root: string) => {
    const files = [root, ...graph(root, packages).files].filter((file) => code(file) && !compiled.has(file))

    for (const [file, run] of await Promise.all(
      [...new Set(files)].map(async (file) => [file, await compile(file, importFrom(file))] as const),
    ))
      compiled.set(file, run)
  }

  const instance = (file: string): object => {
    const known = instances.get(file)

    if (known !== undefined) return known.exports

    if (file.endsWith(".json")) {
      const json = { exports: JSON.parse(fs.readFileSync(file, "utf8")) }
      instances.set(file, json)

      return json.exports
    }

    const run = compiled.get(file)

    if (run === undefined) throw new Error(`${file} is required by a computed path; import it with a literal path`)
    const loaded = { exports: {} }
    instances.set(file, loaded)
    run(loaded.exports, requireFrom(file), loaded, file, path.dirname(file))

    return loaded.exports
  }

  const namespaceOf = (file: string) => {
    const value = instance(file)
    const known = namespaces.get(file) ?? (Array.isArray(value) ? { default: value } : { ...value, default: value })
    namespaces.set(file, known)

    return known
  }

  const requireFrom = (file: string) => {
    const dir = path.dirname(file)

    const require = (id: string) => {
      const shared = provided.get(id)

      if (shared !== undefined) return shared
      const target = resolve(id, dir)

      return local(target) ? instance(target) : nativeRequire(target)
    }

    return Object.assign(require, { resolve: (id: string) => resolve(id, dir) })
  }

  const importFrom =
    (file: string) =>
    async (id: string): Promise<object> => {
      const shared = provided.get(id)

      if (shared !== undefined) return shared
      const target = resolve(id, path.dirname(file))

      if (!local(target)) return import(target)

      if (code(target)) await compileGraph(target)

      return target.endsWith(".json") ? namespaceOf(target) : instance(target)
    }

  await compileGraph(entry)

  return instance(entry)
}

export const watch = (directory: string): Stream.Stream<string, Error> =>
  Stream.callback<string, Error>((queue) =>
    Effect.acquireRelease(
      Effect.try({
        try: () =>
          fs
            .watch(directory, { persistent: false }, (_event, name) => void Queue.offerUnsafe(queue, name ?? ""))
            .on("error", (error) => void Queue.failCauseUnsafe(queue, Cause.fail(error))),
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }),
      (watcher) => Effect.sync(() => watcher.close()),
    ),
  )
