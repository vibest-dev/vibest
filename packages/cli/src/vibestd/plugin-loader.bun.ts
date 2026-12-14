import fs from "node:fs"
import path from "node:path"

import { PluginLoader } from "@vibest/core/plugin"
import * as VibestPlugin from "@vibest/plugin"
import * as VibestPluginBuiltin from "@vibest/plugin/builtin"
import * as VibestPluginHost from "@vibest/plugin/host"
import { parseConfigText } from "@vibest/schema/config-file"
import * as effect from "effect"
import { Effect, Layer, Predicate, Queue, Stream } from "effect"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"

import { evaluate, graph, packageName, watch } from "./plugin-source.bun.ts"

type ModuleExports = Bun.OnLoadResultObject["exports"]

const publicModules = new Map<string, ModuleExports>([
  ["@vibest/plugin", VibestPlugin],
  ["effect", effect],
  ...Object.entries(effect).flatMap(([name, value]): ReadonlyArray<readonly [string, ModuleExports]> =>
    /^[A-Z]/.test(name) && Predicate.isObject(value) ? [[`effect/${name}`, value]] : [],
  ),
])

const builtinModules = new Map<string, ModuleExports>([
  ...publicModules,
  ["@vibest/plugin/builtin", VibestPluginBuiltin],
  ["@vibest/plugin/host", VibestPluginHost],
  ["effect/process/ChildProcess", ChildProcess],
  ["effect/process/ChildProcessSpawner", ChildProcessSpawner],
])

const testBuiltins = (process.env.VIBEST_TEST_BUILTINS ?? "")
  .split(path.delimiter)
  .filter((dir) => dir !== "" && fs.existsSync(dir))
  .map((dir) => fs.realpathSync(dir))

const publicPackages: ReadonlySet<string> = new Set(publicModules.keys().map(packageName))

const builtinPackages: ReadonlySet<string> = new Set(builtinModules.keys().map(packageName))

const underTestBuiltins = (file: string) =>
  testBuiltins.some((dir) => file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep))

const isTestBuiltin = (file: string) => underTestBuiltins(fs.realpathSync(file))

export const makePluginLoader = (): PluginLoader["Service"] => {
  let mapped = false

  return {
    prepare: Effect.sync(() => {
      if (mapped) return
      mapped = true
      Bun.plugin({
        name: "vibest-plugin-runtime",
        setup(build) {
          const object = (exports: ModuleExports) => () => ({ exports, loader: "object" as const })

          for (const [name, value] of publicModules) build.module(name, object(value))
        },
      })
    }),
    parseJsonc: (text) => parseConfigText(text),
    graph: (entry) => graph(entry, isTestBuiltin(entry) ? builtinPackages : publicPackages),
    builtin: isTestBuiltin,
    rejections: Stream.callback<unknown>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const rejected: NodeJS.UnhandledRejectionListener = (reason) => void Queue.offerUnsafe(queue, reason)

          process.on("unhandledRejection", rejected)

          return rejected
        }),
        (rejected) => Effect.sync(() => void process.off("unhandledRejection", rejected)),
      ),
    ),
    load: (entry, builtin) => evaluate(entry, builtin ? builtinModules : publicModules),
    watch,
  }
}

export const layer = Layer.sync(PluginLoader, makePluginLoader)
