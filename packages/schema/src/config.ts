import { Predicate, Result, Schema, Struct } from "effect"

import { ConfigCodemode } from "./config/codemode.ts"
import { ConfigPlugin } from "./config/plugin.ts"
import { ConfigProvider } from "./config/provider.ts"
import { ConfigWorktree } from "./config/worktree.ts"
import { ProjectId } from "./id.ts"
import { isJsonObject } from "./json.ts"

export * as Config from "./config.ts"

const isWhitespace = (ch: string) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f"

const nextSignificant = (chars: ReadonlyArray<string>, start: number): string | undefined => {
  for (let i = start; i < chars.length; i++) {
    const ch = chars[i]!

    if (ch.charCodeAt(0) < 0x80 && isWhitespace(ch)) continue

    if (ch === "/" && i + 1 < chars.length && chars[i + 1] === "/") {
      i += 2

      while (i < chars.length && chars[i] !== "\n") i++

      continue
    }

    if (ch === "/" && i + 1 < chars.length && chars[i + 1] === "*") {
      i += 2

      while (i < chars.length && !(chars[i] === "*" && i + 1 < chars.length && chars[i + 1] === "/")) i++

      i++
      continue
    }

    return ch
  }

  return undefined
}

const stripJsonc = (input: string): string | undefined => {
  const chars = Array.from(input)
  const out: Array<string> = []
  let inString = false

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!

    if (inString) {
      out.push(ch)

      if (ch === "\\") {
        if (i + 1 < chars.length) out.push(chars[++i]!)
      } else if (ch === '"') inString = false

      continue
    }

    if (ch === '"') {
      inString = true
      out.push(ch)
      continue
    }

    if (ch === "/" && chars[i + 1] === "/") {
      i += 2

      for (; i < chars.length; i++) {
        if (chars[i] === "\n") {
          out.push("\n")
          break
        }
      }

      continue
    }

    if (ch === "/" && chars[i + 1] === "*") {
      i += 2
      let closed = false

      for (; i < chars.length; i++) {
        if (chars[i] === "*" && chars[i + 1] === "/") {
          i++
          closed = true
          break
        }

        if (chars[i] === "\n") out.push("\n")
      }

      if (!closed) return undefined

      continue
    }

    if (ch === ",") {
      const next = nextSignificant(chars, i + 1)

      if (next === "}" || next === "]") continue
    }

    out.push(ch)
  }

  return out.join("")
}

export const parse = (text: string): Schema.Json => {
  const stripped = stripJsonc(text)

  if (stripped === undefined) throw new Error("unclosed comment")

  return Schema.decodeUnknownSync(Schema.Json)(JSON.parse(stripped))
}

const Setting = Schema.NonEmptyString

const Relays = Schema.NonEmptyArray(Schema.String.check(Schema.isPattern(/^https:\/\/\S+$/)))

export const Info = Schema.Struct({
  plugins: Schema.optional(
    Schema.Array(ConfigPlugin.Entry).annotate({
      description: "Plugins to load: paths (./, ../, /, file://), opt-in builtin ids (vibest.), or -<id> to remove one",
    }),
  ),
  concurrency: Schema.optional(
    Schema.Array(Schema.Json).annotate({
      description: 'Limits on how many sessions run at once, such as [{ "max": 4 }]',
    }),
  ),
  defaultVibestHarness: Schema.optional(
    Setting.annotate({
      description: "The harness a new root session (bare vibest) uses when none is given; a child keeps its parent's",
    }),
  ),
  defaultVibestRuntime: Schema.optional(
    Setting.annotate({
      description: "The terminal runtime bare vibest uses when none is given and none is detected",
    }),
  ),
  defaultVibestAgent: Schema.optional(
    Setting.annotate({
      description:
        "The agent a new root session (bare vibest) runs as; unset, an interactive terminal asks each time. vibest run starts general",
    }),
  ),
  providers: Schema.optional(ConfigProvider.Info.annotate({ description: "Model providers, keyed by provider id" })),
  codemode: Schema.optional(
    ConfigCodemode.Info.annotate({ description: "CodeMode settings: vibest lists the vibest operations it offers" }),
  ),
  worktree: Schema.optional(
    ConfigWorktree.Info.annotate({ description: "Where vibest makes new worktrees and what it runs in them" }),
  ),
  keepAwake: Schema.optional(
    Schema.Boolean.annotate({
      description: "Keep a Mac from going to sleep while an agent works (true unless set to false)",
    }),
  ),
  relays: Schema.optional(
    Relays.annotate({
      description:
        "The only iroh relay servers (https URLs) this environment may use for environments added by code, its own and the other side's, instead of iroh's public ones; read when vibestd starts",
    }),
  ),
})

export type Info = typeof Info.Type

export const Defaults = Info.mapFields(
  Struct.pick(["defaultVibestHarness", "defaultVibestRuntime", "defaultVibestAgent"]),
).annotate({
  identifier: "ConfigDefaults",
})

const KNOWN = new Set(Object.keys(Info.fields))

const oneLine = (message: string) => message.replaceAll(/\s*\n\s*/g, " ")

const failure = <A>(schema: Schema.Decoder<A>, value: Schema.Json): string | undefined => {
  const result = Schema.decodeUnknownResult(schema)(value)

  return Result.isFailure(result) ? oneLine(result.failure.message) : undefined
}

const success = <A>(schema: Schema.Decoder<A>, value: Schema.Json): A | undefined => {
  const result = Schema.decodeUnknownResult(schema)(value)

  return Result.isSuccess(result) ? result.success : undefined
}

export interface Diagnosed {
  readonly plugins: ReadonlyArray<ConfigPlugin.Entry>
  readonly pluginsInvalid: boolean
  readonly concurrency: Schema.Json | undefined
  readonly concurrencyInvalid: boolean
  readonly defaultVibestHarness: string | undefined
  readonly defaultVibestHarnessInvalid: boolean
  readonly defaultVibestRuntime: string | undefined
  readonly defaultVibestRuntimeInvalid: boolean
  readonly defaultVibestAgent: string | undefined
  readonly defaultVibestAgentInvalid: boolean
  readonly providers: ConfigProvider.Info | undefined
  readonly providersProblem: string | undefined
  readonly codemode: ConfigCodemode.Info | undefined
  readonly codemodeProblem: string | undefined
  readonly worktree: ConfigWorktree.Info | undefined
  readonly worktreeInvalid: boolean
  readonly keepAwake: boolean | undefined
  readonly keepAwakeInvalid: boolean
  readonly relays: ReadonlyArray<string> | undefined
  readonly problems: ReadonlyArray<string>
}

const EMPTY: Diagnosed = {
  plugins: [],
  pluginsInvalid: false,
  concurrency: undefined,
  concurrencyInvalid: false,
  defaultVibestHarness: undefined,
  defaultVibestHarnessInvalid: false,
  defaultVibestRuntime: undefined,
  defaultVibestRuntimeInvalid: false,
  defaultVibestAgent: undefined,
  defaultVibestAgentInvalid: false,
  providers: undefined,
  providersProblem: undefined,
  codemode: undefined,
  codemodeProblem: undefined,
  worktree: undefined,
  worktreeInvalid: false,
  keepAwake: undefined,
  keepAwakeInvalid: false,
  relays: [],
  problems: [],
}

interface ReadEntry {
  readonly entry: ConfigPlugin.Entry | undefined
  readonly problems: ReadonlyArray<string>
}

const entryOf = (value: Schema.Json, index: number): ReadEntry => {
  const label = `plugins[${index}]`

  if (Predicate.isString(value)) {
    const problem = failure(ConfigPlugin.Target, value)

    return problem === undefined
      ? { entry: value, problems: [] }
      : { entry: undefined, problems: [`vibest.json ${label}: ${problem}`] }
  }

  if (!isJsonObject(value))
    return {
      entry: undefined,
      problems: [`vibest.json ${label}: expected a string or { "plugin", "options" }`],
    }

  const problems: Array<string> = []

  if (value.package !== undefined && value.plugin === undefined)
    return { entry: undefined, problems: [`vibest.json ${label} uses "package"; rename that key to "plugin"`] }

  if (value.package !== undefined) problems.push(`vibest.json ${label} "package" is ignored; the key is "plugin"`)

  for (const key of Object.keys(value)) {
    if (key === "plugin" || key === "options" || key === "package") continue

    problems.push(`vibest.json ${label} key "${key}" is unknown and ignored`)
  }

  const decoded = Schema.decodeUnknownResult(ConfigPlugin.WithOptions)(
    value.options === undefined
      ? { plugin: value.plugin ?? null }
      : { plugin: value.plugin ?? null, options: value.options },
  )

  if (Result.isFailure(decoded)) {
    problems.push(`vibest.json ${label}: ${oneLine(decoded.failure.message)}`)

    return { entry: undefined, problems }
  }

  return { entry: decoded.success, problems }
}

interface SettingRead {
  readonly value: string | undefined
  readonly invalid: boolean
}

const settingOf = (
  value: Schema.Json | undefined,
  key: "defaultVibestHarness" | "defaultVibestRuntime" | "defaultVibestAgent",
  problems: Array<string>,
): SettingRead => {
  if (value === undefined) return { value: undefined, invalid: false }

  const decoded = success(Setting, value)

  if (decoded !== undefined) return { value: decoded, invalid: false }

  problems.push(`vibest.json ${key}: expected a non-empty string; it is not applied`)

  return { value: undefined, invalid: true }
}

const RENAMED_RUNTIME =
  'vibest.json key "runtime" is ignored; run vibest in the runtime\'s terminal, pass --runtime, or run vibest config set defaultVibestRuntime <runtime>'

export const diagnose = (raw: Schema.Json): Diagnosed => {
  if (!isJsonObject(raw))
    return {
      ...EMPTY,
      pluginsInvalid: true,
      concurrencyInvalid: true,
      providersProblem: "vibest.json is not a JSON object, so its settings are not applied",
      codemodeProblem: "vibest.json is not a JSON object, so the codemode.vibest allowlist is not applied",
      worktreeInvalid: true,
      keepAwakeInvalid: true,
      relays: undefined,
      defaultVibestHarnessInvalid: true,
      defaultVibestRuntimeInvalid: true,
      defaultVibestAgentInvalid: true,
      problems: ["vibest.json is not a JSON object; the last valid plugins and concurrency are kept"],
    }

  const problems: Array<string> = []
  const plugins: Array<ConfigPlugin.Entry> = []
  let pluginsInvalid = false
  let concurrency: Schema.Json | undefined
  let concurrencyInvalid = false

  if (raw.runtime !== undefined) problems.push(RENAMED_RUNTIME)

  for (const key of Object.keys(raw).sort()) {
    if (key === "runtime" || KNOWN.has(key)) continue

    problems.push(`vibest.json key "${key}" is unknown and ignored`)
  }

  if (raw.plugins !== undefined) {
    if (!Array.isArray(raw.plugins)) {
      pluginsInvalid = true
      problems.push("vibest.json plugins: expected a list of entries; the last valid list is kept")
    } else {
      for (const [index, value] of raw.plugins.entries()) {
        const read = entryOf(value, index)

        problems.push(...read.problems)

        if (read.entry !== undefined) plugins.push(read.entry)
      }
    }
  }

  if (raw.concurrency !== undefined) {
    if (!Array.isArray(raw.concurrency)) {
      concurrencyInvalid = true
      problems.push(
        'vibest.json concurrency: expected a list of rules such as [{ "max": 4 }]; the last valid rules are kept',
      )
    } else concurrency = raw.concurrency
  }

  let providers: ConfigProvider.Info | undefined
  let providersProblem: string | undefined

  if (raw.providers !== undefined) {
    if (!isJsonObject(raw.providers)) providersProblem = "vibest.json providers: expected an object; it is not applied"
    else {
      ConfigProvider.notes(raw.providers, problems)

      const decoded = Schema.decodeUnknownResult(ConfigProvider.Info)(raw.providers)

      if (Result.isFailure(decoded)) providersProblem = `vibest.json providers: ${oneLine(decoded.failure.message)}`
      else providers = decoded.success
    }

    if (providersProblem !== undefined) problems.push(providersProblem)
  }

  let codemode: ConfigCodemode.Info | undefined
  let codemodeProblem: string | undefined

  if (raw.codemode !== undefined) {
    if (!isJsonObject(raw.codemode))
      codemodeProblem = "vibest.json codemode: expected an object; the allowlist is not applied"
    else {
      for (const key of Object.keys(raw.codemode)) {
        if (key === "vibest") continue

        problems.push(`vibest.json codemode key "${key}" is unknown and ignored`)
      }

      const decoded = Schema.decodeUnknownResult(ConfigCodemode.Info)({ vibest: raw.codemode.vibest })

      if (Result.isFailure(decoded))
        codemodeProblem = `vibest.json codemode: ${oneLine(decoded.failure.message)}; the allowlist is not applied`
      else codemode = decoded.success
    }

    if (codemodeProblem !== undefined) problems.push(codemodeProblem)
  }

  let worktree: ConfigWorktree.Info | undefined
  let worktreeInvalid = false

  if (raw.worktree !== undefined) {
    if (!isJsonObject(raw.worktree)) {
      worktreeInvalid = true
      problems.push(
        'vibest.json worktree: expected an object such as { "directory": "~/worktrees" }; it is not applied',
      )
    } else {
      for (const key of Object.keys(raw.worktree)) {
        if (Object.hasOwn(ConfigWorktree.Info.fields, key)) continue

        problems.push(`vibest.json worktree key "${key}" is unknown and ignored`)
      }

      const decoded = Schema.decodeUnknownResult(ConfigWorktree.Info)(raw.worktree)

      if (Result.isFailure(decoded)) {
        worktreeInvalid = true
        problems.push(`vibest.json worktree: ${oneLine(decoded.failure.message)}; it is not applied`)
      } else {
        worktree = decoded.success

        for (const key of Object.keys(worktree.setup ?? {})) {
          if (Schema.is(ProjectId)(key)) continue

          problems.push(`vibest.json worktree.setup key "${key}" is not a project id, as vibest project ls shows it`)
        }
      }
    }
  }

  const keepAwake = raw.keepAwake === undefined ? undefined : success(Schema.Boolean, raw.keepAwake)
  const keepAwakeInvalid = raw.keepAwake !== undefined && keepAwake === undefined

  if (keepAwakeInvalid) problems.push("vibest.json keepAwake: expected true or false; it is not applied")

  const relays = raw.relays === undefined ? [] : success(Relays, raw.relays)

  if (relays === undefined)
    problems.push("vibest.json relays: expected a list of https URLs; environments added by code stay off")

  const defaultVibestHarness = settingOf(raw.defaultVibestHarness, "defaultVibestHarness", problems)
  const defaultVibestRuntime = settingOf(raw.defaultVibestRuntime, "defaultVibestRuntime", problems)
  const defaultVibestAgent = settingOf(raw.defaultVibestAgent, "defaultVibestAgent", problems)

  return {
    plugins,
    pluginsInvalid,
    concurrency,
    concurrencyInvalid,
    defaultVibestHarness: defaultVibestHarness.value,
    defaultVibestHarnessInvalid: defaultVibestHarness.invalid,
    defaultVibestRuntime: defaultVibestRuntime.value,
    defaultVibestRuntimeInvalid: defaultVibestRuntime.invalid,
    defaultVibestAgent: defaultVibestAgent.value,
    defaultVibestAgentInvalid: defaultVibestAgent.invalid,
    providers,
    providersProblem,
    codemode,
    codemodeProblem,
    worktree,
    worktreeInvalid,
    keepAwake,
    keepAwakeInvalid,
    relays,
    problems,
  }
}
