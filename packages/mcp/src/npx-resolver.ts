import { PrivateFile } from "@vibest/core/effect/private-file"
import { Config, Duration, Effect, FileSystem, Match, Option, Path, Predicate, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export * as NpxResolver from "./npx-resolver.ts"

const CACHE_VERSION = 3
const FORCE_CACHE_TIMEOUT = Duration.seconds(30)
const NPM_CONFIG_TIMEOUT = Duration.seconds(5)

const EXACT_PACKAGE_SPEC_RE =
  /^((?:@[^/@]+\/)?[^/@]+)@=?[vV]?(\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?(?:\+[0-9A-Za-z][0-9A-Za-z.-]*)?)$/

const NpxCacheEntrySchema = Schema.Struct({
  resolvedBin: Schema.String,
  isJs: Schema.Boolean,
})

type NpxCacheEntry = typeof NpxCacheEntrySchema.Type

const NpxCacheSchema = Schema.Struct({
  version: Schema.Literal(CACHE_VERSION),
  entries: Schema.Record(Schema.String, NpxCacheEntrySchema),
})

type NpxCache = typeof NpxCacheSchema.Type

const PackageJsonSchema = Schema.Struct({
  bin: Schema.optional(Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)])),
  version: Schema.optional(Schema.String),
})

const decodeNpxCache = Schema.decodeUnknownOption(Schema.fromJsonString(NpxCacheSchema))
const decodePackageJson = Schema.decodeUnknownOption(Schema.fromJsonString(PackageJsonSchema))

export interface NpxResolution {
  readonly binPath: string
  readonly extraArgs: ReadonlyArray<string>
  readonly isJs: boolean
}

export interface ResolveOptions {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly vibestHome: string
  readonly npmCacheDir?: string | undefined
  readonly spawner?: ChildProcessSpawner.ChildProcessSpawner["Service"] | undefined
  readonly populateOnMiss?: boolean | undefined
}

interface ParsedInvocation {
  readonly packageSpec: string
  readonly binName?: string
  readonly extraArgs: ReadonlyArray<string>
}

interface ExactPackageSpec {
  readonly packageName: string
  readonly version: string
}

type PackageFlag = { readonly skip: number; readonly value?: string } | "invalid" | undefined

const packageFlag = (args: ReadonlyArray<string>, i: number, names: ReadonlyArray<string>): PackageFlag => {
  const arg = args[i] ?? ""

  if (arg === "-y" || arg === "--yes") return { skip: 0 }

  if (names.includes(arg)) {
    const value = args[i + 1]

    return !value || value.startsWith("-") ? "invalid" : { skip: 1, value }
  }

  if (!arg.startsWith("--package=")) return undefined
  const value = arg.slice("--package=".length)

  return value ? { skip: 0, value } : "invalid"
}

export const parseNpxArgs = (args: ReadonlyArray<string>): ParsedInvocation | undefined => {
  const separatorIndex = args.indexOf("--")
  const before = separatorIndex >= 0 ? args.slice(0, separatorIndex) : args
  const after = separatorIndex >= 0 ? args.slice(separatorIndex + 1) : []
  const positionals: Array<string> = []
  let packageSpec: string | undefined
  let sawPackageFlag = false
  let foundFirstPositional = false

  for (let i = 0; i < before.length; i++) {
    const arg = before[i]

    if (arg === undefined) return undefined

    if (foundFirstPositional) {
      positionals.push(arg)
      continue
    }

    const flag = packageFlag(before, i, ["-p", "--package"])

    if (flag === "invalid") return undefined

    if (flag !== undefined) {
      if (flag.value !== undefined) {
        packageSpec ??= flag.value
        sawPackageFlag = true
      }

      i += flag.skip
      continue
    }

    if (arg.startsWith("-")) return undefined
    positionals.push(arg)
    foundFirstPositional = true
  }

  const separatedAfter = separatorIndex >= 0 && after.length > 0 ? ["--", ...after] : after

  if (sawPackageFlag) {
    const binName = positionals[0]

    if (!packageSpec || !binName) return undefined

    return { packageSpec, binName, extraArgs: positionals.slice(1).concat(separatedAfter) }
  }

  const packagePositional = positionals[0]

  if (!packagePositional) return undefined

  return { packageSpec: packagePositional, extraArgs: positionals.slice(1).concat(separatedAfter) }
}

export const parseNpmExecArgs = (args: ReadonlyArray<string>): ParsedInvocation | undefined => {
  if (args[0] !== "exec") return undefined
  const execArgs = args.slice(1)
  const separatorIndex = execArgs.indexOf("--")

  if (separatorIndex < 0) return undefined
  const before = execArgs.slice(0, separatorIndex)
  const after = execArgs.slice(separatorIndex + 1)
  let packageSpec: string | undefined

  for (let i = 0; i < before.length; i++) {
    const arg = before[i]

    if (arg === undefined) return undefined
    const flag = packageFlag(before, i, ["--package"])

    if (flag === "invalid") return undefined

    if (flag !== undefined) {
      packageSpec ??= flag.value
      i += flag.skip
      continue
    }

    if (arg.startsWith("-")) return undefined
  }

  const binName = after[0]

  if (!packageSpec || !binName) return undefined

  return { packageSpec, binName, extraArgs: after.slice(1) }
}

const parseExactPackageSpec = (spec: string): ExactPackageSpec | undefined => {
  const [, packageName, version] = EXACT_PACKAGE_SPEC_RE.exec(spec.trim()) ?? []

  return packageName && version ? { packageName, version } : undefined
}

const defaultBinName = (packageName: string): string => {
  if (packageName.startsWith("@")) {
    const parts = packageName.split("/")

    return parts[1] ?? packageName.replace("@", "").replace("/", "-")
  }

  return packageName
}

const buildBinCandidates = (packageName: string, explicitBin?: string): ReadonlyArray<string> => {
  const candidates: Array<string> = []

  if (explicitBin) candidates.push(explicitBin)

  if (packageName.startsWith("@")) {
    const parts = packageName.split("/")
    const namePart = parts[1] ?? ""
    const scopePart = parts[0]?.replace("@", "") ?? ""

    if (namePart) candidates.push(namePart)

    if (scopePart && namePart) candidates.push(`${scopePart}-${namePart}`)
  } else {
    candidates.push(packageName)
  }

  return [...new Set(candidates.filter((c) => c.length > 0))]
}

const detectJsBinary = (fs: FileSystem.FileSystem, path: Path.Path, binPath: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const ext = path.extname(binPath).toLowerCase()

    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return true

    const content = yield* fs.readFileString(binPath).pipe(Effect.orElseSucceed(() => ""))
    const firstLine = content.slice(0, 256).split("\n")[0] ?? ""

    return firstLine.startsWith("#!") && firstLine.includes("node")
  })

const findNodeModulesDir = (path: Path.Path, packageDir: string): string => {
  const parts = packageDir.split(path.sep)
  const idx = parts.lastIndexOf("node_modules")

  return idx >= 0 ? parts.slice(0, idx + 1).join(path.sep) : path.join(packageDir, "..")
}

const readPackageJson = (
  fs: FileSystem.FileSystem,
  packageJsonPath: string,
): Effect.Effect<Option.Option<typeof PackageJsonSchema.Type>> =>
  fs.readFileString(packageJsonPath).pipe(
    Effect.map(decodePackageJson),
    Effect.orElseSucceed(() => Option.none()),
  )

const findCachedPackageDir = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  cacheDir: string,
  { packageName, version }: ExactPackageSpec,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const npxDir = path.join(cacheDir, "_npx")
    const entries = yield* fs.readDirectory(npxDir).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))

    if (entries.length === 0) return undefined
    const packagePathParts = packageName.startsWith("@") ? packageName.split("/") : [packageName]

    const withMtime: Array<{ readonly name: string; readonly mtime: number }> = []

    for (const name of entries) {
      const info = yield* fs.stat(path.join(npxDir, name)).pipe(Effect.orElseSucceed(() => undefined))

      if (info?.type !== "Directory") continue
      const mtime = Option.isSome(info.mtime) ? info.mtime.value.getTime() : 0
      withMtime.push({ name, mtime })
    }

    for (const entry of withMtime.toSorted((a, b) => b.mtime - a.mtime)) {
      const pkgDir = path.join(npxDir, entry.name, "node_modules", ...packagePathParts)
      const parsed = yield* readPackageJson(fs, path.join(pkgDir, "package.json"))

      if (Option.isSome(parsed) && parsed.value.version === version) return pkgDir
    }

    return undefined
  })

const resolveFromNpmCache = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  cacheDir: string,
  packageSpec: ExactPackageSpec,
  binName?: string,
): Effect.Effect<NpxCacheEntry | undefined> =>
  Effect.gen(function* () {
    const packageDir = yield* findCachedPackageDir(fs, path, cacheDir, packageSpec)

    if (!packageDir) return undefined
    const parsedPkg = yield* readPackageJson(fs, path.join(packageDir, "package.json"))

    if (Option.isNone(parsedPkg)) return undefined
    const pkg = parsedPkg.value

    if (pkg.bin === undefined) return undefined
    let chosenBinName: string | undefined
    let binRel: string | undefined

    if (Predicate.isString(pkg.bin)) {
      chosenBinName = defaultBinName(packageSpec.packageName)
      binRel = pkg.bin
    } else {
      const candidates = buildBinCandidates(packageSpec.packageName, binName)

      for (const candidate of candidates) {
        const value = pkg.bin[candidate]

        if (value) {
          chosenBinName = candidate
          binRel = value
          break
        }
      }

      if (!binRel) {
        const firstEntry = Object.entries(pkg.bin)[0]

        if (firstEntry) {
          chosenBinName = firstEntry[0]
          binRel = firstEntry[1]
        }
      }
    }

    if (!binRel) return undefined
    const nodeModulesDir = findNodeModulesDir(path, packageDir)
    const binLink = chosenBinName ? path.join(nodeModulesDir, ".bin", chosenBinName) : undefined

    const linkExists = binLink !== undefined ? yield* fs.exists(binLink).pipe(Effect.orElseSucceed(() => false)) : false

    let resolvedBin =
      linkExists && binLink !== undefined ? yield* fs.realPath(binLink).pipe(Effect.orElseSucceed(() => "")) : ""

    if (!resolvedBin) {
      resolvedBin = path.resolve(packageDir, binRel)
      const binExists = yield* fs.exists(resolvedBin).pipe(Effect.orElseSucceed(() => false))

      if (!binExists) return undefined
    }

    const isJs = yield* detectJsBinary(fs, path, resolvedBin)

    return { resolvedBin, isJs }
  })

const detectNpmCacheDir = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"] | undefined,
  override?: string,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    if (override) return override

    const fromEnv = yield* Config.String("NPM_CONFIG_CACHE").pipe(Config.withDefault(""), Effect.orDie)

    if (fromEnv) return fromEnv

    if (!spawner) return undefined

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make("npm", ["config", "get", "cache"], {
            stdin: "ignore",
            stdout: "pipe",
            stderr: "ignore",
          }),
        )

        const chunks: Array<string> = []

        yield* handle.stdout.pipe(
          Stream.decodeText(),
          Stream.runForEach((chunk) =>
            Effect.sync(() => {
              chunks.push(chunk)
            }),
          ),
        )

        const code = yield* handle.exitCode

        if (Number(code) !== 0) return undefined
        const trimmed = chunks.join("").trim()

        return trimmed.length > 0 ? trimmed : undefined
      }),
    ).pipe(
      Effect.timeoutOption(NPM_CONFIG_TIMEOUT),
      Effect.map((opt) => Option.getOrUndefined(opt)),
      Effect.orElseSucceed(() => undefined),
    )
  })

const cacheFilePath = (path: Path.Path, vibestHome: string): string =>
  path.join(vibestHome, "cache", "npx-bin-cache.json")

const loadCache = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vibestHome: string,
): Effect.Effect<NpxCache | undefined> =>
  fs.readFileString(cacheFilePath(path, vibestHome)).pipe(
    Effect.map((raw) => Option.getOrUndefined(decodeNpxCache(raw))),
    Effect.orElseSucceed(() => undefined),
  )

const saveCacheEntry = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vibestHome: string,
  key: string,
  entry: NpxCacheEntry,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const file = cacheFilePath(path, vibestHome)
    const existing = yield* loadCache(fs, path, vibestHome)
    const entries = { ...existing?.entries, [key]: entry }
    yield* PrivateFile.writeAtomic(fs, path, file, JSON.stringify({ version: CACHE_VERSION, entries }, null, 2))
  }).pipe(Effect.ignore)

const populateNpmCache = (
  packageSpec: string,
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"] | undefined,
): Effect.Effect<void> => {
  if (!spawner) return Effect.void

  return Effect.scoped(
    spawner
      .spawn(
        ChildProcess.make("npm", ["exec", "--yes", "--package", packageSpec, "--", "node", "-e", "1"], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(
        Effect.flatMap((handle) => handle.exitCode),
        Effect.timeoutOption(FORCE_CACHE_TIMEOUT),
        Effect.asVoid,
        Effect.ignore,
      ),
  )
}

export const resolve = Effect.fn("NpxResolver.resolve")(function* (
  options: ResolveOptions,
): Effect.fn.Return<NpxResolution | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const parsed = Match.value(options.command).pipe(
    Match.when("npx", () => parseNpxArgs(options.args)),
    Match.when("npm", () => parseNpmExecArgs(options.args)),
    Match.orElse(() => undefined),
  )

  if (!parsed) return undefined
  const packageSpec = parseExactPackageSpec(parsed.packageSpec)

  if (!packageSpec) return undefined
  const cacheKey = JSON.stringify([options.command, parsed.packageSpec, parsed.binName ?? ""])
  const cache = yield* loadCache(fs, path, options.vibestHome)
  const cached = cache?.entries[cacheKey]

  if (cached && (yield* fs.exists(cached.resolvedBin).pipe(Effect.orElseSucceed(() => false)))) {
    return { binPath: cached.resolvedBin, extraArgs: parsed.extraArgs, isJs: cached.isJs }
  }

  const npmCacheDir = yield* detectNpmCacheDir(options.spawner, options.npmCacheDir)

  if (!npmCacheDir) return undefined
  const resolved = yield* resolveFromNpmCache(fs, path, npmCacheDir, packageSpec, parsed.binName)

  if (resolved) {
    yield* saveCacheEntry(fs, path, options.vibestHome, cacheKey, resolved)

    return { binPath: resolved.resolvedBin, extraArgs: parsed.extraArgs, isJs: resolved.isJs }
  }

  if (options.populateOnMiss === false) return undefined
  yield* populateNpmCache(parsed.packageSpec, options.spawner)

  const afterInstall = yield* resolveFromNpmCache(fs, path, npmCacheDir, packageSpec, parsed.binName)

  if (!afterInstall) return undefined
  yield* saveCacheEntry(fs, path, options.vibestHome, cacheKey, afterInstall)

  return { binPath: afterInstall.resolvedBin, extraArgs: parsed.extraArgs, isJs: afterInstall.isJs }
})

export const rewriteCommand = Effect.fn("NpxResolver.rewriteCommand")(function* (
  options: ResolveOptions,
): Effect.fn.Return<
  {
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly resolved: boolean
  },
  never,
  FileSystem.FileSystem | Path.Path
> {
  const hit = yield* resolve(options)

  if (!hit) return { command: options.command, args: options.args, resolved: false }

  if (hit.isJs) {
    return {
      command: "node",
      args: [hit.binPath, ...hit.extraArgs],
      resolved: true,
    }
  }

  return {
    command: hit.binPath,
    args: hit.extraArgs,
    resolved: true,
  }
})
