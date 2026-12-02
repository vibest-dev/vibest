import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import util from "node:util"

import type { BunPlugin } from "bun"

import pkg from "../package.json" with { type: "json" }
import { packDirectoryArchive } from "../src/assets-archive.ts"
import { detectPlatformTarget, PLATFORM_TARGETS, type PlatformTarget } from "../src/platform-target.ts"

const cliDir = path.dirname(import.meta.dir)
const repoDir = path.resolve(cliDir, "../..")

const cargoTargetRoot = () => {
  const configured = process.env.CARGO_TARGET_DIR

  return configured ? path.resolve(repoDir, configured) : path.join(repoDir, "target")
}

const rustBinaryPath = (native: boolean, target?: PlatformTarget) =>
  native
    ? path.join(cargoTargetRoot(), "release", "vibest")
    : path.join(cargoTargetRoot(), target!.rustTarget, "release", "vibest")

export const buildRustEntrypoint = (outfile: string, target?: PlatformTarget): number => {
  const resolvedOut = path.resolve(cliDir, outfile)
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true })

  const hostTarget = detectPlatformTarget()
  const targetId = target?.id ?? hostTarget
  const native = target === undefined || target.id === hostTarget
  const prebuiltDir = process.env.VIBEST_RUST_BINS_DIR

  if (prebuiltDir) {
    const prebuiltBin = path.join(prebuiltDir, targetId, "vibest")

    if (!fs.existsSync(prebuiltBin)) {
      console.error(`build: VIBEST_RUST_BINS_DIR is set but missing prebuilt binary: ${prebuiltBin}`)

      return 1
    }

    fs.copyFileSync(prebuiltBin, resolvedOut)
    fs.chmodSync(resolvedOut, 0o755)

    return 0
  }

  const useZigbuild = !native && target.os === "linux" && Bun.which("cargo-zigbuild") !== null
  const zigTarget = useZigbuild && target.libc === "glibc" ? `${target.rustTarget}.2.17` : target?.rustTarget

  const argv = native
    ? ["cargo", "build", "--release", "--package", "vibest"]
    : useZigbuild
      ? ["cargo", "zigbuild", "--release", "--package", "vibest", "--target", zigTarget!]
      : ["cargo", "build", "--release", "--package", "vibest", "--target", target.rustTarget]

  const built = Bun.spawnSync(argv, {
    cwd: repoDir,
    env: { ...process.env, VIBEST_VERSION: pkg.version },
    stdio: ["inherit", "inherit", "inherit"],
  })

  if (built.exitCode !== 0) return built.exitCode

  fs.copyFileSync(rustBinaryPath(native, target), resolvedOut)
  fs.chmodSync(resolvedOut, 0o755)

  return 0
}

const PGO_PRIORITY = ["foreground", "import-check"] as const

const SIGNALS: ReadonlyArray<readonly [NodeJS.Signals, number]> = [
  ["SIGHUP", 1],
  ["SIGINT", 2],
  ["SIGTERM", 15],
]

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

    const archive = packDirectoryArchive([
      { prefix: "harnesses", dir: targetHarnessesDir },
      { prefix: "skills", dir: path.join(repoDir, "skills") },
    ])

    const archivePath = path.join(stageDir, "vibest-assets.bin")
    fs.writeFileSync(archivePath, archive)

    return { archivePath, cleanup: () => fs.rmSync(stageDir, { recursive: true, force: true }) }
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
  readonly out: string
  readonly archivePath: string
  readonly bytecode: boolean
  readonly bytecodeOrder?: ReadonlyArray<string> | undefined
  readonly jitPolicy?: number | undefined
  readonly target?: Bun.Build.CompileTarget | undefined
}

type CompileObject = Exclude<NonNullable<Bun.BuildConfig["compile"]>, boolean | Bun.Build.CompileTarget>

type ExtendedCompileOptions = CompileObject & {
  bytecodeOrder?: Array<string>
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

  if (options.bytecodeOrder && options.bytecodeOrder.length > 0) compile.bytecodeOrder = [...options.bytecodeOrder]

  if (options.jitPolicy !== undefined) compile.jitPolicy = options.jitPolicy

  const result = await Bun.build({
    entrypoints: [path.join(cliDir, "src/main.ts")],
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

const isolatedEnv = (pgoHome: string) =>
  Object.fromEntries([
    ...Object.entries(process.env).filter(
      ([key, value]) => value !== undefined && !key.startsWith("VIBEST_") && key !== "BUN_BYTECODE_ORDER_OUT",
    ),
    ["VIBEST_HOME", pgoHome],
  ])

const readDaemonPid = (pgoHome: string): number | undefined => {
  const pidFile = path.join(pgoHome, "vibestd.pid")

  if (!fs.existsSync(pidFile)) return undefined

  const match = /"pid"\s*:\s*(\d+)/.exec(fs.readFileSync(pidFile, "utf8"))

  return match ? Number(match[1]) : undefined
}

const stopTempDaemon = (pgoHome: string) => {
  const pid = readDaemonPid(pgoHome)

  if (pid === undefined) return

  try {
    process.kill(pid, "SIGTERM")
  } catch {
    return
  }

  for (let i = 0; i < 60; i++) {
    try {
      process.kill(pid, 0)
      Bun.sleepSync(50)
    } catch {
      return
    }
  }

  try {
    process.kill(pid, "SIGKILL")
  } catch {
    return
  }
}

export const buildBinaries = async (
  jobs: ReadonlyArray<BuildJob>,
  options: {
    readonly noBytecode?: boolean
    readonly harnessesDir?: string
    readonly prebuiltHarnesses?: boolean
  } = {},
): Promise<number> => {
  const prepared = prepareAssetsArchive(options.harnessesDir, options.prebuiltHarnesses)
  const { archivePath } = prepared

  try {
    if (options.noBytecode) {
      for (const job of jobs) {
        const code = await compileBinary({
          out: path.resolve(cliDir, job.outfile),
          archivePath,
          bytecode: false,
          target: job.target,
        })

        if (code !== 0) return code
      }

      return 0
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vpgo-"))
    const pgoHome = path.join(tempDir, "h")
    fs.mkdirSync(pgoHome, { recursive: true })

    let activeChild: Bun.Subprocess | undefined
    let cleaned = false

    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      stopTempDaemon(pgoHome)
      fs.rmSync(tempDir, { recursive: true, force: true })
    }

    const runProbe = async (
      probeBin: string,
      args: ReadonlyArray<string>,
      env: Record<string, string>,
    ): Promise<{ readonly exitCode: number; readonly stderr: string }> => {
      const proc = Bun.spawn([probeBin, ...args], {
        cwd: tempDir,
        env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      })

      activeChild = proc

      try {
        const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()])

        return { exitCode, stderr }
      } finally {
        activeChild = undefined
      }
    }

    const handlers = SIGNALS.map(([signal, code]) => {
      const handler = () => {
        try {
          activeChild?.kill(signal)
        } catch {}

        cleanup()
        prepared.cleanup()
        process.exit(128 + code)
      }

      process.on(signal, handler)

      return [signal, handler] as const
    })

    try {
      const probeBin = path.join(tempDir, "vibest-probe")

      const probeExit = await compileBinary({
        out: probeBin,
        archivePath,
        bytecode: true,
      })

      if (probeExit !== 0) return probeExit

      const baseEnv = isolatedEnv(pgoHome)
      const importOrderFile = path.join(tempDir, "order-import-check.txt")

      const importResult = await runProbe(probeBin, ["daemon", "import-check"], {
        ...baseEnv,
        BUN_BYTECODE_ORDER_OUT: importOrderFile,
      })

      if (importResult.exitCode !== 0) {
        process.stderr.write(
          `PGO probe \`vibestd daemon import-check\` exited ${importResult.exitCode}:\n${importResult.stderr}`,
        )

        return importResult.exitCode
      }

      const fgOrderFile = path.join(tempDir, "order-foreground.txt")

      const fgProc = Bun.spawn([probeBin, "daemon", "--foreground"], {
        cwd: tempDir,
        env: { ...baseEnv, BUN_BYTECODE_ORDER_OUT: fgOrderFile },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      })

      activeChild = fgProc

      try {
        const sockPath = path.join(pgoHome, "vibest.sock")
        const deadline = Date.now() + 15_000
        let exitedEarly: number | undefined

        while (Date.now() < deadline && !fs.existsSync(sockPath)) {
          if (fgProc.exitCode !== null) {
            exitedEarly = fgProc.exitCode
            break
          }

          Bun.sleepSync(50)
        }

        if (exitedEarly !== undefined) {
          const stderr = await new Response(fgProc.stderr).text()
          process.stderr.write(`PGO probe \`vibestd daemon --foreground\` exited early (${exitedEarly}):\n${stderr}`)

          return exitedEarly === 0 ? 1 : exitedEarly
        }

        if (!fs.existsSync(sockPath)) {
          try {
            fgProc.kill("SIGKILL")
          } catch {}

          const [, stderr] = await Promise.all([fgProc.exited, new Response(fgProc.stderr).text()])

          process.stderr.write(
            `PGO probe \`vibestd daemon --foreground\` timed out waiting for ${sockPath}:\n${stderr}`,
          )

          return 1
        }

        fgProc.kill("SIGTERM")

        const killTimer = setTimeout(() => {
          try {
            fgProc.kill("SIGKILL")
          } catch {}
        }, 5_000)

        let result: readonly [number, string]

        try {
          result = await Promise.all([fgProc.exited, new Response(fgProc.stderr).text()])
        } finally {
          clearTimeout(killTimer)
        }

        const [exitCode, stderr] = result

        if (exitCode !== 0 && exitCode !== 130) {
          process.stderr.write(`PGO probe \`vibestd daemon --foreground\` exited ${exitCode}:\n${stderr}`)

          return exitCode
        }
      } finally {
        activeChild = undefined
      }

      const orderFiles = PGO_PRIORITY.flatMap((name) => {
        const orderFile = path.join(tempDir, `order-${name}.txt`)

        return fs.existsSync(orderFile) && fs.statSync(orderFile).size > 0 ? [orderFile] : []
      })

      for (const job of jobs) {
        const code = await compileBinary({
          out: path.resolve(cliDir, job.outfile),
          archivePath,
          bytecode: true,
          bytecodeOrder: orderFiles,
          jitPolicy: 100,
          target: job.target,
        })

        if (code !== 0) return code
      }

      return 0
    } finally {
      for (const [signal, handler] of handlers) process.off(signal, handler)
      cleanup()
    }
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
      harnessesDir: prebuiltHarnesses ?? path.join(cliDir, "harnesses"),
      prebuiltHarnesses: prebuiltHarnesses !== undefined,
    })

    if (cliCode !== 0) process.exit(cliCode)

    process.exit(buildRustEntrypoint("dist/vibest"))
  }

  const [outfile, targetArg] = positionals
  const matched = targetArg ? PLATFORM_TARGETS.find((t) => t.bunTarget === targetArg) : undefined

  if (targetArg && !matched) {
    console.error(`build: unknown bun target ${targetArg}`)
    process.exit(1)
  }

  const exitCode = await buildBinaries([{ outfile: outfile!, target: matched?.bunTarget }], {
    noBytecode: values["no-bytecode"],
    harnessesDir: prebuiltHarnesses ?? path.join(cliDir, "harnesses"),
    prebuiltHarnesses: prebuiltHarnesses !== undefined,
  })

  process.exit(exitCode)
}
