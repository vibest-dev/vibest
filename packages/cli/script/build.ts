import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import util from "node:util"
import zlib from "node:zlib"

import type { BunPlugin } from "bun"

import pkg from "../package.json" with { type: "json" }
import { packFiles } from "./assets-archive.ts"
import {
  assertNativeTarget,
  detectPlatformTarget,
  findTarget,
  PLATFORM_TARGETS,
  type PlatformTarget,
} from "./platform-target.ts"
import { skillFiles } from "./skill-files.ts"

const cliDir = path.dirname(import.meta.dir)
const repoDir = path.resolve(cliDir, "../..")

const GOARCH = { arm64: "arm64", x64: "amd64" } as const

const WORKERS = ["attention-ui-worker.ts", "search-index-worker.bun.ts"].map((name) =>
  path.join(cliDir, "src/vibestd", name),
)

const webApp = path.join(repoDir, "apps/vibest-web")

const buildWeb = (): string => {
  const built = Bun.spawnSync([process.execPath, "run", "build"], {
    cwd: webApp,
    stdio: ["inherit", "inherit", "inherit"],
  })

  if (built.exitCode !== 0) process.exit(built.exitCode ?? 1)

  const dist = path.join(webApp, "dist")

  checkBrotli(dist)

  return dist
}

export const checkBrotli = (dist: string): void => {
  for (const rel of fs.readdirSync(dist, { recursive: true, encoding: "utf8" })) {
    if (!rel.endsWith(".br")) continue

    const identity = fs.readFileSync(path.join(dist, rel.slice(0, -3)))

    if (!zlib.brotliDecompressSync(fs.readFileSync(path.join(dist, rel))).equals(identity))
      throw new Error(`build: ${rel} does not decompress to ${rel.slice(0, -3)}`)
  }
}

export const buildGoEntrypoint = (outfile: string, target?: PlatformTarget): number => {
  const resolvedOut = path.resolve(cliDir, outfile)
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true })

  const platform = target ?? findTarget(detectPlatformTarget())!
  const ldflags = ["-s", "-w", "-buildid=", `-X github.com/vibest-dev/vibest/go/cli.Version=${pkg.version}`]

  if (platform.libc === "musl") ldflags.push("-X github.com/vibest-dev/vibest/go/update.BuiltLibc=musl")

  const built = Bun.spawnSync(
    [
      "go",
      "build",
      "-trimpath",
      "-buildvcs=false",
      `-ldflags=${ldflags.join(" ")}`,
      "-o",
      resolvedOut,
      "./go/cmd/vibest",
    ],
    {
      cwd: repoDir,
      env: { ...process.env, CGO_ENABLED: "0", GOOS: platform.os, GOARCH: GOARCH[platform.cpu] },
      stdio: ["inherit", "inherit", "inherit"],
    },
  )

  return built.exitCode ?? 1
}

const EXEC_ARGV = ["--smol", "--use-system-ca", "--no-warnings", "--"]

export const prepareAssetsArchive = (harnessesDir?: string, prebuilt = false) => {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-assets-"))

  try {
    const targetHarnessesDir = harnessesDir ?? path.join(stageDir, "harnesses")

    if (!prebuilt) {
      const buildHarnesses = Bun.spawnSync(
        [process.execPath, path.join(cliDir, "script/build-harnesses.ts"), targetHarnessesDir],
        {
          cwd: cliDir,
          stdio: ["inherit", "inherit", "inherit"],
        },
      )

      if (buildHarnesses.exitCode !== 0) {
        fs.rmSync(stageDir, { recursive: true, force: true })
        process.exit(buildHarnesses.exitCode ?? 1)
      }
    }

    const harnessFiles = fs
      .readdirSync(targetHarnessesDir, { recursive: true, encoding: "utf8" })
      .map((rel) => rel.split(path.sep).join("/"))
      .filter((rel) => fs.statSync(path.join(targetHarnessesDir, rel)).isFile())

    const archive = packFiles([
      ...harnessFiles.map((rel) => ({ path: `harnesses/${rel}`, file: path.join(targetHarnessesDir, rel) })),
      ...skillFiles().map(({ rel, file }) => ({ path: `skills/${rel}`, file })),
    ])

    const hash = new Bun.CryptoHasher("sha256").update(archive).digest("hex").slice(0, 16)
    const archivePath = path.join(cliDir, "dist", `vibest-assets-${hash}.bin`)
    fs.mkdirSync(path.dirname(archivePath), { recursive: true })
    const tmp = `${archivePath}.${process.pid}.tmp`
    fs.writeFileSync(tmp, archive)
    fs.renameSync(tmp, archivePath)

    return {
      archivePath,
      cleanup: () => fs.rmSync(stageDir, { recursive: true, force: true }),
    }
  } catch (error) {
    fs.rmSync(stageDir, { recursive: true, force: true })
    throw error
  }
}

const embeddedAssetsPlugin = (archivePath: string): BunPlugin => ({
  name: "vibest-embedded-assets",
  setup(build) {
    build.onLoad({ filter: /packages[/\\]cli[/\\]src[/\\]vibestd[/\\]embedded-assets\.ts$/ }, () => ({
      loader: "js",
      contents: [
        'import { readFileSync } from "node:fs"',
        'import { materializeAssets } from "./assets.ts"',
        'import { VERSION } from "../version.ts"',
        `import archive from ${JSON.stringify(archivePath.replaceAll("\\", "/"))} with { type: "file" }`,
        "export const loadEmbeddedAssets = () => readFileSync(archive)",
        "export const materializeEmbedded = (home) => materializeAssets(home, VERSION, loadEmbeddedAssets())",
      ].join("\n"),
    }))
  },
})

export interface BuildJob {
  readonly outfile: string
  readonly target?: Bun.Build.CompileTarget | undefined
}

const embeddedWebPlugin = (distDir: string): BunPlugin => ({
  name: "vibest-embedded-web",
  setup(build) {
    build.onLoad({ filter: /packages[/\\]cli[/\\]src[/\\]vibestd[/\\]web-files\.ts$/ }, () => {
      const files = fs
        .readdirSync(distDir, { recursive: true, encoding: "utf8" })
        .filter((rel) => fs.statSync(path.join(distDir, rel)).isFile())
        .map((rel) => rel.split(path.sep).join("/"))

      return {
        loader: "js",
        contents: [
          ...files.map(
            (rel, index) =>
              `import file${index} from ${JSON.stringify(path.join(distDir, rel).replaceAll("\\", "/"))} with { type: "file" }`,
          ),
          `export const webFiles = () => ({ ${files.map((rel, index) => `${JSON.stringify(rel)}: file${index}`).join(", ")} })`,
        ].join("\n"),
      }
    })
  },
})

const irohAddonPlugin = ({ os, cpu, libc }: PlatformTarget): BunPlugin => {
  const addon = `@number0/iroh-${os}-${cpu}${libc === undefined ? "" : libc === "musl" ? "-musl" : "-gnu"}`
  Bun.resolveSync(addon, path.dirname(fs.realpathSync(Bun.resolveSync("@number0/iroh", cliDir))))

  return {
    name: "vibest-iroh-addon",
    setup(build) {
      build.onResolve({ filter: /^@number0\/iroh-/ }, ({ path }) =>
        path === addon || path.startsWith(`${addon}/`) ? undefined : { path, external: true },
      )
    },
  }
}

interface CompileOptions {
  readonly entry?: string | undefined
  readonly out: string
  readonly archivePath: string
  readonly webDir: string
  readonly target?: Bun.Build.CompileTarget | undefined
}

type CompileObject = Exclude<NonNullable<Bun.BuildConfig["compile"]>, boolean | Bun.Build.CompileTarget>

const compileBinary = async (options: CompileOptions): Promise<number> => {
  fs.mkdirSync(path.dirname(options.out), { recursive: true })

  const compile: CompileObject = {
    outfile: options.out,
    aot: true,
    aotAllowCodeFromDisk: true,
    autoloadBunfig: false,
    autoloadDotenv: false,
    autoloadTsconfig: false,
    autoloadPackageJson: false,
    execArgv: EXEC_ARGV,
  }

  if (options.target) compile.target = options.target

  const platform =
    PLATFORM_TARGETS.find((target) => target.bunTarget === options.target) ?? findTarget(detectPlatformTarget())!

  const result = await Bun.build({
    entrypoints: [options.entry ?? path.join(cliDir, "src/main.ts"), ...WORKERS],
    naming: { entry: "[name].[ext]" },
    tsconfig: path.join(cliDir, "tsconfig.json"),
    plugins: [embeddedAssetsPlugin(options.archivePath), embeddedWebPlugin(options.webDir), irohAddonPlugin(platform)],
    define: {
      VIBEST_VERSION: JSON.stringify(pkg.version),
    },
    compile,
  })

  if (!result.success) {
    for (const log of result.logs) console.error(log)

    return 1
  }

  return 0
}

const ARCHIVE_READ_WINDOW_MS = 60 * 60 * 1000

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

const pruneArchives = (keep: string) => {
  const dist = path.dirname(keep)

  for (const name of fs.readdirSync(dist)) {
    const file = path.join(dist, name)
    const writer = /^vibest-assets-[0-9a-f]+\.bin\.(\d+)\.tmp$/.exec(name)?.[1]

    const stale =
      writer === undefined
        ? /^vibest-assets-[0-9a-f]+\.bin$/.test(name) &&
          file !== keep &&
          Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > ARCHIVE_READ_WINDOW_MS
        : !alive(Number(writer))

    if (stale) fs.rmSync(file, { force: true })
  }
}

export const buildBinaries = async (
  jobs: ReadonlyArray<BuildJob>,
  options: {
    readonly entry?: string
    readonly harnessesDir?: string
    readonly prebuiltHarnesses?: boolean
    readonly webDir?: string | undefined
  } = {},
): Promise<number> => {
  for (const job of jobs) {
    if (job.target === undefined) continue
    const matched = PLATFORM_TARGETS.find((t) => t.bunTarget === job.target)

    if (!matched) {
      console.error(`build: unknown bun target ${job.target}`)

      return 1
    }

    assertNativeTarget(matched)
  }

  const prepared = prepareAssetsArchive(options.harnessesDir, options.prebuiltHarnesses)
  const { archivePath } = prepared

  try {
    let webDir: string

    if (options.webDir) {
      checkBrotli(options.webDir)
      webDir = options.webDir
    } else {
      webDir = buildWeb()
    }

    for (const job of jobs) {
      const code = await compileBinary({
        entry: options.entry,
        out: path.resolve(cliDir, job.outfile),
        archivePath,
        webDir,
        target: job.target,
      })

      if (code !== 0) return code
    }

    pruneArchives(archivePath)

    return 0
  } finally {
    prepared.cleanup()
  }
}

if (import.meta.main) {
  const { values, positionals } = util.parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      "prebuilt-harnesses": { type: "string" },
      "prebuilt-web": { type: "string" },
    },
  })

  const prebuiltHarnesses = values["prebuilt-harnesses"]
    ? path.resolve(cliDir, values["prebuilt-harnesses"])
    : undefined

  const prebuiltWeb = values["prebuilt-web"] ? path.resolve(cliDir, values["prebuilt-web"]) : undefined

  if (positionals.length === 0) {
    const cliCode = await buildBinaries([{ outfile: "dist/vibestd" }], {
      harnessesDir: prebuiltHarnesses ?? path.join(cliDir, "dist", "harnesses"),
      prebuiltHarnesses: prebuiltHarnesses !== undefined,
      webDir: prebuiltWeb,
    })

    if (cliCode !== 0) process.exit(cliCode)

    process.exit(buildGoEntrypoint("dist/vibest"))
  }

  const [outfile, targetArg] = positionals
  const matched = targetArg ? PLATFORM_TARGETS.find((t) => t.bunTarget === targetArg) : undefined

  if (targetArg && !matched) {
    console.error(`build: unknown bun target ${targetArg}`)
    process.exit(1)
  }

  const exitCode = await buildBinaries([{ outfile: outfile!, target: matched?.bunTarget }], {
    harnessesDir: prebuiltHarnesses ?? path.join(cliDir, "dist", "harnesses"),
    prebuiltHarnesses: prebuiltHarnesses !== undefined,
    webDir: prebuiltWeb,
  })

  process.exit(exitCode)
}
