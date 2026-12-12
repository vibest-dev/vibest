import fs from "node:fs"
import module from "node:module"
import os from "node:os"
import path from "node:path"
import url from "node:url"
import vm from "node:vm"

import { Predicate } from "effect"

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

const TOP_LEVEL_AWAIT = /"await" can only be used inside an "async" function/

const PROVIDED = new Set(["effect", "@vibest/plugin"])

const buildFailure = (logs: ReadonlyArray<{ readonly message: string }>) =>
  logs.some((log) => TOP_LEVEL_AWAIT.test(log.message))
    ? "a plugin cannot use top-level await: move it into effect or setup"
    : logs.map((log) => log.message).join("; ")

export const evaluate = async (entry: string, provided: ReadonlyMap<string, unknown>) => {
  const built = await Bun.build({
    entrypoints: [entry],
    format: "cjs",
    target: "bun",
    packages: "external",
    throw: false,
  })

  const output = built.outputs[0]

  if (!built.success || output === undefined) throw new Error(buildFailure(built.logs))
  const run: unknown = vm.runInThisContext((await output.text()).replace(/^\/\/ @bun[^\n]*\n/, ""), { filename: entry })

  if (!Predicate.isFunction(run)) throw new Error("the plugin did not build to a CommonJS function")
  const nativeRequire = module.createRequire(entry)

  const require = (id: string) => {
    if (provided.has(id)) return provided.get(id)

    if (PROVIDED.has(packageName(id)))
      throw new Error(
        `Cannot find package '${packageName(id)}' for '${id}': vibestd provides @vibest/plugin, effect and effect/<Module>`,
      )

    return nativeRequire(id)
  }

  const loaded = { exports: {} }
  run(loaded.exports, require, loaded, entry, path.dirname(entry))

  return loaded.exports
}

export const watch = (directory: string, changed: (name: string) => void, failed: (error: Error) => void) => {
  const watcher = fs.watch(directory, { persistent: false }, (_event, name) => changed(name ?? ""))
  watcher.on("error", (error) => {
    watcher.close()
    failed(error)
  })

  return () => watcher.close()
}
