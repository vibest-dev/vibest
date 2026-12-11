import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import util from "node:util"

import type { BunPlugin } from "bun"

import pkg from "../package.json" with { type: "json" }
import { packFiles } from "../src/assets-archive.ts"
import { detectPlatformTarget, findTarget, PLATFORM_TARGETS, type PlatformTarget } from "../src/platform-target.ts"
import { skillFiles } from "./skill-files.ts"

const cliDir = path.dirname(import.meta.dir)
const repoDir = path.resolve(cliDir, "../..")

const GOARCH = { arm64: "arm64", x64: "amd64" } as const

const ATTENTION_UI_WORKER = path.join(repoDir, "packages/platform-bun/src/attention-ui-worker.ts")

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

  return built.exitCode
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
        process.exit(buildHarnesses.exitCode)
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
    build.onLoad({ filter: /packages[/\\]cli[/\\]src[/\\]embedded-assets\.ts$/ }, () => ({
      loader: "js",
      contents: [
        'import { readFileSync } from "node:fs"',
        'import { materializeAssets } from "./assets-archive.ts"',
        'import { VERSION } from "./version.ts"',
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

interface CompileOptions {
  readonly entry?: string | undefined
  readonly out: string
  readonly archivePath: string
  readonly bytecode: boolean
  readonly jitPolicy?: number | undefined
  readonly target?: Bun.Build.CompileTarget | undefined
}

type CompileObject = Exclude<NonNullable<Bun.BuildConfig["compile"]>, boolean | Bun.Build.CompileTarget>

type ExtendedCompileOptions = CompileObject & {
  jitPolicy?: number
}

const compileBinary = async (options: CompileOptions): Promise<number> => {
  fs.mkdirSync(path.dirname(options.out), { recursive: true })

  const compile: ExtendedCompileOptions = {
    outfile: options.out,
    autoloadBunfig: false,
    autoloadDotenv: false,
    autoloadTsconfig: false,
    autoloadPackageJson: false,
    execArgv: EXEC_ARGV,
  }

  if (options.target) compile.target = options.target

  if (options.jitPolicy !== undefined) compile.jitPolicy = options.jitPolicy

  const result = await Bun.build({
    entrypoints: [options.entry ?? path.join(cliDir, "src/main.ts"), ATTENTION_UI_WORKER],
    naming: { entry: "[name].[ext]" },
    tsconfig: path.join(cliDir, "tsconfig.json"),
    plugins: [embeddedAssetsPlugin(options.archivePath)],
    format: "esm",
    bytecode: options.bytecode,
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
    readonly noBytecode?: boolean
    readonly harnessesDir?: string
    readonly prebuiltHarnesses?: boolean
  } = {},
): Promise<number> => {
  const prepared = prepareAssetsArchive(options.harnessesDir, options.prebuiltHarnesses)
  const { archivePath } = prepared

  try {
    for (const job of jobs) {
      const code = await compileBinary({
        entry: options.entry,
        out: path.resolve(cliDir, job.outfile),
        archivePath,
        bytecode: !options.noBytecode,
        jitPolicy: options.noBytecode ? undefined : 100,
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
      "no-bytecode": { type: "boolean", default: false },
      "prebuilt-harnesses": { type: "string" },
    },
  })

  const prebuiltHarnesses = values["prebuilt-harnesses"]
    ? path.resolve(cliDir, values["prebuilt-harnesses"])
    : undefined

  if (positionals.length === 0) {
    const cliCode = await buildBinaries([{ outfile: "dist/vibestd" }], {
      noBytecode: values["no-bytecode"],
      harnessesDir: prebuiltHarnesses ?? path.join(cliDir, "dist", "harnesses"),
      prebuiltHarnesses: prebuiltHarnesses !== undefined,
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
    noBytecode: values["no-bytecode"],
    harnessesDir: prebuiltHarnesses ?? path.join(cliDir, "dist", "harnesses"),
    prebuiltHarnesses: prebuiltHarnesses !== undefined,
  })

  process.exit(exitCode)
}
