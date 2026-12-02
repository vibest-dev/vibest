import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { commands as builtinCommands } from "@vibest/plugin-builtins"
import { Effect, Exit, Option, Predicate } from "effect"
import { type Command, GlobalFlag, type Param } from "effect/cli"

import pkg from "../package.json" with { type: "json" }
import { userOnly } from "../src/caller.ts"
import { clients } from "../src/client.ts"
import { Commands } from "../src/commands/commands.ts"
import { type Spec } from "../src/framework/spec.ts"
import { ROOT_HELP_FOOTER } from "../src/root-help.ts"

const CLI_DIR = path.resolve(import.meta.dirname, "..")
const REPO_DIR = path.resolve(CLI_DIR, "../..")
const TIMEOUT = 60_000

interface RawPrimitive {
  readonly _tag: string
  readonly choiceKeys?: ReadonlyArray<string>
}

interface RawParam {
  readonly _tag: string
  readonly kind: string
  readonly param: RawParam
  readonly name: string
  readonly description: Option.Option<string>
  readonly aliases: ReadonlyArray<string>
  readonly primitiveType: RawPrimitive
  readonly typeName?: string
  readonly hidden: boolean
  readonly min: Option.Option<number>
  readonly max: Option.Option<number>
  readonly parse: (args: {
    readonly flags: Readonly<Record<string, ReadonlyArray<string>>>
    readonly arguments: ReadonlyArray<string>
  }) => Effect.Effect<
    readonly [ReadonlyArray<string>, boolean | string | number | Option.Option<string> | ReadonlyArray<string>]
  >
}

interface RawConfig {
  readonly flags: ReadonlyArray<Param.Any>
  readonly arguments: ReadonlyArray<Param.Any>
  readonly orderedParams: ReadonlyArray<Param.Any>
}

interface RawCommand {
  readonly name: string
  readonly alias?: string
  readonly shortDescription?: string
  readonly description?: string
  readonly unlisted?: boolean
  readonly config: RawConfig
  readonly subcommands: ReadonlyArray<{
    readonly group?: string
    readonly commands: ReadonlyArray<Command.Command.Any>
  }>
}

interface ParamMeta {
  readonly single: RawParam
  readonly optional: boolean
  readonly repeated: boolean
  readonly min: number | undefined
  readonly max: number | undefined
}

interface DumpedFlag {
  readonly name: string
  readonly aliases: ReadonlyArray<string>
  readonly type: string
  readonly choices: ReadonlyArray<string>
  readonly description: string
  readonly hidden: boolean
  readonly optional: boolean
  readonly repeated: boolean
  readonly min?: number
  readonly max?: number
  readonly default?: boolean | string | number
}

interface DumpedArg {
  readonly name: string
  readonly type: string
  readonly choices: ReadonlyArray<string>
  readonly description: string
  readonly required: boolean
  readonly variadic: boolean
  readonly min?: number
  readonly max?: number
  readonly default?: boolean | string | number
}

interface DumpedParamRef {
  readonly kind: string
  readonly name: string
}

interface DumpedCommand {
  readonly name: string
  readonly alias: string | null
  readonly group: string | null
  readonly summary: string | null
  readonly description: string
  readonly hidden: boolean
  readonly arguments: ReadonlyArray<DumpedArg>
  readonly flags: ReadonlyArray<DumpedFlag>
  readonly paramOrder: ReadonlyArray<DumpedParamRef>
  readonly commands: ReadonlyArray<DumpedCommand>
}

interface DumpedSpec {
  readonly rootFooter: string
  readonly builtins: ReadonlyArray<DumpedFlag>
  readonly root: DumpedCommand
}

interface ExecResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

function isRawCommand(command: Command.Command.Any): command is Command.Command.Any & RawCommand {
  return Predicate.hasProperty(command, "config")
}

function asRawCommand(command: Command.Command.Any): RawCommand {
  if (!isRawCommand(command)) {
    throw new Error(`command ${command.name} is missing internal config`)
  }

  return command
}

function isRawParam(param: Param.Any): param is Param.Any & RawParam {
  return Predicate.hasProperty(param, "_tag")
}

function asRawParam(param: Param.Any): RawParam {
  if (!isRawParam(param)) {
    throw new Error("param is missing internal _tag")
  }

  return param
}

function walkParam(param: RawParam, optional = false, repeated = false, min?: number, max?: number): ParamMeta {
  if (Predicate.isTagged(param, "Single")) return { single: param, optional, repeated, min, max }

  if (Predicate.isTagged(param, "Optional")) return walkParam(param.param, true, repeated, min, max)

  if (Predicate.isTagged(param, "Variadic")) {
    return walkParam(param.param, optional, true, Option.getOrUndefined(param.min), Option.getOrUndefined(param.max))
  }

  return walkParam(param.param, optional, repeated, min, max)
}

function defaultScalar(param: RawParam): boolean | string | number | undefined {
  const exit = Effect.runSyncExit(param.parse({ flags: {}, arguments: [] }))

  if (!Exit.isSuccess(exit)) return undefined

  const value = exit.value[1]

  if (Option.isOption(value) || Array.isArray(value)) return undefined

  return Predicate.isBoolean(value) || Predicate.isString(value) || Predicate.isNumber(value) ? value : undefined
}

function dumpFlag(param: RawParam): DumpedFlag {
  const info = walkParam(param)
  const fallback = defaultScalar(param)

  return {
    name: info.single.name,
    aliases: [...info.single.aliases],
    type: info.single.typeName ?? info.single.primitiveType._tag,
    choices: [...(info.single.primitiveType.choiceKeys ?? [])],
    description: Option.getOrElse(info.single.description, () => ""),
    hidden: info.single.hidden,
    optional: info.optional || fallback !== undefined || (info.repeated && (info.min === undefined || info.min === 0)),
    repeated: info.repeated,
    ...(info.min !== undefined && { min: info.min }),
    ...(info.max !== undefined && { max: info.max }),
    ...(fallback !== undefined && { default: fallback }),
  }
}

function dumpArg(param: RawParam): DumpedArg {
  const info = walkParam(param)
  const fallback = defaultScalar(param)
  const isOptional = info.optional || fallback !== undefined
  const required = !isOptional && (!info.repeated || (info.min !== undefined && info.min > 0))

  return {
    name: info.single.name,
    type: info.single.typeName ?? info.single.primitiveType._tag,
    choices: [...(info.single.primitiveType.choiceKeys ?? [])],
    description: Option.getOrElse(info.single.description, () => ""),
    required,
    variadic: info.repeated,
    ...(info.min !== undefined && { min: info.min }),
    ...(info.max !== undefined && { max: info.max }),
    ...(fallback !== undefined && { default: fallback }),
  }
}

function dumpParamOrder(param: RawParam): DumpedParamRef {
  const info = walkParam(param)

  return { kind: info.single.kind, name: info.single.name }
}

function dumpRawCommand(command: RawCommand, group: string | null): DumpedCommand {
  const children: Array<DumpedCommand> = []

  for (const bucket of command.subcommands) {
    for (const child of bucket.commands) {
      children.push(dumpRawCommand(asRawCommand(child), bucket.group ?? null))
    }
  }

  return {
    name: command.name,
    alias: command.alias ?? null,
    group,
    summary: command.shortDescription ?? null,
    description: command.description ?? "",
    hidden: command.unlisted ?? false,
    arguments: command.config.arguments.map((arg) => dumpArg(asRawParam(arg))),
    flags: command.config.flags.map((flag) => dumpFlag(asRawParam(flag))),
    paramOrder: command.config.orderedParams.map((param) => dumpParamOrder(asRawParam(param))),
    commands: children,
  }
}

function dumpSpecNode(node: Spec.Any, extraAfter?: string, extras: ReadonlyArray<RawCommand> = []): DumpedCommand {
  const raw = asRawCommand(node.spec)
  const entries = Object.values(node.commands)

  const insertAt =
    extraAfter === undefined ? entries.length : entries.findIndex((child) => child.name === extraAfter) + 1

  const before = entries.slice(0, insertAt).map((child) => dumpSpecNode(child))
  const injected = extras.map((child) => dumpRawCommand(child, null))
  const after = entries.slice(insertAt).map((child) => dumpSpecNode(child))

  return {
    name: node.name,
    alias: raw.alias ?? null,
    group: node.group ?? null,
    summary: raw.shortDescription ?? null,
    description: raw.description ?? "",
    hidden: raw.unlisted ?? false,
    arguments: raw.config.arguments.map((arg) => dumpArg(asRawParam(arg))),
    flags: raw.config.flags.map((flag) => dumpFlag(asRawParam(flag))),
    paramOrder: raw.config.orderedParams.map((param) => dumpParamOrder(asRawParam(param))),
    commands: [...before, ...injected, ...after],
  }
}

function dumpTypeScriptSpec(): DumpedSpec {
  const extras = builtinCommands(userOnly, clients).map(asRawCommand)
  const builtins = GlobalFlag.BuiltIns.map((global) => dumpFlag(asRawParam(global.flag)))

  return {
    rootFooter: ROOT_HELP_FOOTER,
    builtins,
    root: dumpSpecNode(Commands, "update", extras),
  }
}

function cargoTargetRoot(): string {
  const configured = process.env.CARGO_TARGET_DIR

  return configured ? path.resolve(REPO_DIR, configured) : path.join(REPO_DIR, "target")
}

function dumpRustSpec(): DumpedSpec {
  const targetRoot = cargoTargetRoot()
  const hasRelease = fs.existsSync(path.join(targetRoot, "release/vibest"))

  const cargoArgs = hasRelease
    ? ["run", "--quiet", "--release", "--package", "vibest", "--example", "dump_spec"]
    : ["run", "--quiet", "--package", "vibest", "--example", "dump_spec"]

  const result = childProcess.spawnSync("cargo", cargoArgs, {
    cwd: REPO_DIR,
    env: { ...process.env, VIBEST_VERSION: pkg.version },
    encoding: "utf8",
  })

  if (result.status !== 0) {
    throw new Error(`cargo dump_spec failed (${result.status}): ${result.stderr}`)
  }

  return JSON.parse(result.stdout) as DumpedSpec
}

function collectCommandPaths(node: DumpedCommand, prefix: ReadonlyArray<string> = []): Array<ReadonlyArray<string>> {
  const paths: Array<ReadonlyArray<string>> = [prefix]

  for (const child of node.commands) {
    const canonical = [...prefix, child.name]
    paths.push(...collectCommandPaths(child, canonical))

    if (child.alias !== null) {
      paths.push([...prefix, child.alias])
    }
  }

  return paths
}

function runBinary(bin: string, args: ReadonlyArray<string>): Effect.Effect<ExecResult, Error> {
  return Effect.callback((resume) => {
    const child = childProcess.spawn(bin, args, {
      cwd: REPO_DIR,
      stdio: ["ignore", "pipe", "pipe"],
    })

    const stdoutChunks: Array<Buffer> = []
    const stderrChunks: Array<Buffer> = []

    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk))
    child.on("error", (error) => resume(Effect.fail(error)))
    child.on("close", (code) => {
      resume(
        Effect.succeed({
          code: code ?? -1,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
        }),
      )
    })
  })
}

describe("Rust CLI spec lockstep and --help parity", () => {
  it(
    "matches TypeScript Commands, BuiltIns, and ROOT_HELP_FOOTER structurally",
    () => {
      const tsSpec = dumpTypeScriptSpec()
      const rustSpec = dumpRustSpec()

      assert.deepStrictEqual(rustSpec, tsSpec)
    },
    TIMEOUT,
  )

  it.effect(
    "matches packages/cli/dist/vibest-cli byte-for-byte for root and every command, subcommand, and alias",
    () =>
      Effect.gen(function* () {
        const rustBin = path.join(CLI_DIR, "dist/vibest")
        const cliBin = path.join(CLI_DIR, "dist/vibest-cli")
        assert.isTrue(fs.existsSync(rustBin), `missing ${rustBin}; run pnpm build first`)
        assert.isTrue(fs.existsSync(cliBin), `missing ${cliBin}; run pnpm build first`)

        const tsSpec = dumpTypeScriptSpec()
        const paths = collectCommandPaths(tsSpec.root)
        assert.isAbove(paths.length, 60)

        const mismatches: Array<string> = []

        yield* Effect.forEach(
          paths,
          (cmdPath) =>
            Effect.gen(function* () {
              const longArgs = [...cmdPath, "--help"]
              const shortArgs = [...cmdPath, "-h"]

              const [rustLong, cliLong, rustShort] = yield* Effect.all(
                [runBinary(rustBin, longArgs), runBinary(cliBin, longArgs), runBinary(rustBin, shortArgs)],
                { concurrency: 3 },
              )

              const label = cmdPath.length === 0 ? "vibest" : `vibest ${cmdPath.join(" ")}`

              if (rustLong.code !== 0 || cliLong.code !== 0 || rustShort.code !== 0) {
                mismatches.push(
                  `${label}: exit codes rust=${rustLong.code} cli=${cliLong.code} short=${rustShort.code}`,
                )

                return
              }

              if (rustLong.stdout !== cliLong.stdout) {
                mismatches.push(`${label} --help stdout differs`)
              }

              if (rustLong.stderr !== cliLong.stderr) {
                mismatches.push(`${label} --help stderr differs`)
              }

              if (rustShort.stdout !== cliLong.stdout || rustShort.stderr !== cliLong.stderr) {
                mismatches.push(`${label} -h differs from --help`)
              }
            }),
          { concurrency: 8 },
        )

        assert.deepStrictEqual(mismatches, [])
      }),
    TIMEOUT,
  )

  it.effect(
    "matches vibest-cli on unknown paths, duplicate help flags, case-sensitive boolean literals, and harness hook --help",
    () =>
      Effect.gen(function* () {
        const rustBin = path.join(CLI_DIR, "dist/vibest")
        const cliBin = path.join(CLI_DIR, "dist/vibest-cli")

        const cases: ReadonlyArray<ReadonlyArray<string>> = [
          ["nonexistent", "--help"],
          ["skill", "list", "--help"],
          ["harness", "hook", "--help"],
          ["harness", "hook", "-h"],
          ["--help", "--help"],
          ["-h", "-h"],
          ["ls", "-h", "--help"],
          ["ls", "-ah"],
          ["peek", "ses_1", "-n=hello"],
          ["--new", "True", "ls", "--help"],
          ["--new", "y", "ls", "--help"],
        ]

        yield* Effect.forEach(
          cases,
          (argv) =>
            Effect.gen(function* () {
              const [rustResult, cliResult] = yield* Effect.all([runBinary(rustBin, argv), runBinary(cliBin, argv)], {
                concurrency: 2,
              })

              assert.deepStrictEqual(rustResult, cliResult, `mismatch for ${argv.join(" ")}`)
            }),
          { concurrency: 4 },
        )
      }),
    TIMEOUT,
  )

  it.effect(
    "matches packages/cli/dist/vibest-cli byte-for-byte for --completions across all 6 shells and invalid/edge fallbacks",
    () =>
      Effect.gen(function* () {
        const rustBin = path.join(CLI_DIR, "dist/vibest")
        const cliBin = path.join(CLI_DIR, "dist/vibest-cli")
        assert.isTrue(fs.existsSync(rustBin), `missing ${rustBin}; run pnpm build first`)
        assert.isTrue(fs.existsSync(cliBin), `missing ${cliBin}; run pnpm build first`)

        const shells = ["bash", "zsh", "fish", "powershell", "sh", "pwsh"] as const

        yield* Effect.forEach(
          shells,
          (shell) =>
            Effect.gen(function* () {
              const separateArgs = ["--completions", shell]
              const inlineArgs = [`--completions=${shell}`]

              const [rustSeparate, cliSeparate, rustInline] = yield* Effect.all(
                [runBinary(rustBin, separateArgs), runBinary(cliBin, separateArgs), runBinary(rustBin, inlineArgs)],
                { concurrency: 3 },
              )

              assert.strictEqual(rustSeparate.code, 0, `--completions ${shell} rust exit`)
              assert.strictEqual(cliSeparate.code, 0, `--completions ${shell} cli exit`)
              assert.strictEqual(rustInline.code, 0, `--completions=${shell} rust exit`)
              assert.strictEqual(rustSeparate.stderr, "", `--completions ${shell} rust stderr`)
              assert.strictEqual(rustSeparate.stdout, cliSeparate.stdout, `--completions ${shell} stdout mismatch`)
              assert.strictEqual(rustInline.stdout, cliSeparate.stdout, `--completions=${shell} stdout mismatch`)
            }),
          { concurrency: 6 },
        )

        const edgeCases: ReadonlyArray<ReadonlyArray<string>> = [
          ["--completions"],
          ["--completions", "tcsh"],
          ["--completions=tcsh"],
          ["--completions", "zsh", "--completions", "bash"],
          ["--completions", "zsh", "--help"],
          ["--completions", "zsh", "--unknown"],
          ["completion", "bash"],
          ["completion", "zsh"],
          ["completion", "fish"],
          ["completion", "tcsh"],
        ]

        yield* Effect.forEach(
          edgeCases,
          (argv) =>
            Effect.gen(function* () {
              const [rustResult, cliResult] = yield* Effect.all([runBinary(rustBin, argv), runBinary(cliBin, argv)], {
                concurrency: 2,
              })

              assert.deepStrictEqual(rustResult, cliResult, `mismatch for ${argv.join(" ")}`)
            }),
          { concurrency: 4 },
        )
      }),
    TIMEOUT,
  )
})
