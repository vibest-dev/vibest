import { Predicate, Result, Schema, SchemaGetter, Struct } from "effect"

import { ConfigProvider } from "./provider.ts"

const KNOWN = new Set(["plugins", "concurrency", "defaultHarness", "defaultRuntime", "providers", "codemode"])

const isRecord = (value: Schema.Json): value is Schema.JsonObject => Predicate.isObject(value) && !Array.isArray(value)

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

export const parseConfigText = (text: string): Schema.Json => {
  const stripped = stripJsonc(text)

  if (stripped === undefined) throw new Error("unclosed comment")

  return Schema.decodeUnknownSync(Schema.Json)(JSON.parse(stripped))
}

export const isPluginPath = (target: string) =>
  target.startsWith("/") || target.startsWith("./") || target.startsWith("../") || target.startsWith("file://")

const pluginTargetIssue = (target: string): string | undefined => {
  if (target.startsWith("-")) return target.length > 1 ? undefined : '"-" removes nothing'

  if (isPluginPath(target) || target.startsWith("vibest.")) return undefined

  return `${JSON.stringify(target)} is not a path (./, ../, /, file://) or a builtin id (vibest.); npm plugins are not loaded`
}

export const PluginTarget = Schema.String.check(Schema.makeFilter(pluginTargetIssue))

export const PluginObject = Schema.Struct({
  plugin: PluginTarget,
  options: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
})

export const PluginEntry = Schema.Union([PluginTarget, PluginObject])

export type PluginEntry = typeof PluginEntry.Type

export const ConcurrencyRule = Schema.Struct({
  max: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
})

export const CodemodeConfig = Schema.Struct({
  vibest: Schema.optional(Schema.Union([Schema.Literal(false), Schema.Array(Schema.Json)])),
})

export type CodemodeConfig = typeof CodemodeConfig.Type

const modelSchema = ConfigProvider.Info.fields.models.from.schema.value

const compatibilitySchema = modelSchema.fields.compatibility.from.schema

const appliedCompatibility = compatibilitySchema.mapFields(Struct.pick(["mediaInput"]))

const namedSettings = new Set(Object.keys(ConfigProvider.Settings.schema.fields))

const passthroughSettings = (records: typeof ConfigProvider.Settings.records) =>
  Schema.Record(Schema.String, Schema.Json).pipe(
    Schema.decodeTo(Schema.StructWithRest(Schema.Struct({}), records), {
      decode: SchemaGetter.transform((input) => {
        const kept: { [key: string]: Schema.Json } = {}

        for (const [key, value] of Object.entries(input)) {
          if (namedSettings.has(key) || value === undefined) continue

          kept[key] = value
        }

        return kept
      }),
      encode: SchemaGetter.transform((settings) => {
        const kept: { [key: string]: Schema.Json } = {}

        for (const [key, value] of Object.entries(settings)) {
          if (value !== undefined) kept[key] = value
        }

        return kept
      }),
    }),
  )

const appliedModel = modelSchema.mapFields((fields) => ({
  ...Struct.pick(fields, ["modelID", "type", "package", "headers", "body", "disabled"]),
  settings: Schema.optional(passthroughSettings(modelSchema.fields.settings.from.schema.records)),
  compatibility: Schema.optional(appliedCompatibility),
}))

const appliedProvider = ConfigProvider.Info.mapFields((fields) => ({
  ...Struct.pick(fields, ["canonical", "name", "env", "package", "headers", "body"]),
  settings: Schema.optional(passthroughSettings(ConfigProvider.Settings.records)),
  models: Schema.optional(Schema.Record(Schema.String, appliedModel)),
}))

export const ProvidersConfig = Schema.Record(Schema.String, appliedProvider)

export type ProvidersConfig = typeof ProvidersConfig.Type

const providerFields = new Set(Object.keys(ConfigProvider.Info.fields))

const appliedProviderFields = new Set(Object.keys(appliedProvider.fields))

const modelFields = new Set(Object.keys(modelSchema.fields))

const appliedModelFields = new Set(Object.keys(appliedModel.fields))

const compatibilityFields = new Set(Object.keys(compatibilitySchema.fields))

const appliedCompatibilityFields = new Set(Object.keys(appliedCompatibility.fields))

const fieldProblem = (label: string, key: string, upstream: ReadonlySet<string>) =>
  `vibest.json ${label} key "${key}" is ${upstream.has(key) ? "ignored" : "unknown and ignored"}`

const note = (
  label: string,
  key: string,
  upstream: ReadonlySet<string>,
  applied: ReadonlySet<string>,
  problems: Array<string>,
) => {
  if (applied.has(key)) return false

  problems.push(fieldProblem(label, key, upstream))

  return true
}

const noteSettings = (value: Schema.Json, label: string, problems: Array<string>) => {
  if (!isRecord(value)) return

  for (const key of Object.keys(value))
    if (namedSettings.has(key)) problems.push(fieldProblem(label, key, namedSettings))
}

const noteProviders = (value: Schema.JsonObject, problems: Array<string>) => {
  for (const [id, provider] of Object.entries(value)) {
    if (!isRecord(provider)) continue

    const label = `providers.${id}`

    for (const key of Object.keys(provider)) {
      if (note(label, key, providerFields, appliedProviderFields, problems)) continue

      if (key === "settings") noteSettings(provider.settings ?? null, `${label}.settings`, problems)
      else if (key === "models") {
        const modelsValue = provider.models

        if (modelsValue === undefined || !isRecord(modelsValue)) continue

        for (const [modelId, model] of Object.entries(modelsValue)) {
          if (model === undefined || !isRecord(model)) continue

          const modelLabel = `${label}.models.${modelId}`

          for (const modelKey of Object.keys(model)) {
            if (note(modelLabel, modelKey, modelFields, appliedModelFields, problems)) continue

            if (modelKey === "settings") noteSettings(model.settings ?? null, `${modelLabel}.settings`, problems)
            else if (modelKey === "compatibility") {
              const compatibility = model.compatibility

              if (compatibility === undefined || !isRecord(compatibility)) continue

              for (const compatKey of Object.keys(compatibility))
                note(
                  `${modelLabel}.compatibility`,
                  compatKey,
                  compatibilityFields,
                  appliedCompatibilityFields,
                  problems,
                )
            }
          }
        }
      }
    }
  }
}

const Setting = Schema.NonEmptyString

export const ConfigFile = Schema.Struct({
  plugins: Schema.optional(Schema.Array(PluginEntry)),
  concurrency: Schema.optional(Schema.Array(Schema.Json)),
  defaultHarness: Schema.optional(Setting),
  defaultRuntime: Schema.optional(Setting),
  providers: Schema.optional(ProvidersConfig),
  codemode: Schema.optional(CodemodeConfig),
})

export type ConfigFile = typeof ConfigFile.Type

export const ConfigDefaults = ConfigFile.mapFields(Struct.pick(["defaultHarness", "defaultRuntime"])).annotate({
  identifier: "ConfigDefaults",
})

const oneLine = (message: string) => message.replaceAll(/\s*\n\s*/g, " ")

const failure = <A>(schema: Schema.Decoder<A>, value: Schema.Json): string | undefined => {
  const result = Schema.decodeUnknownResult(schema)(value)

  return Result.isFailure(result) ? oneLine(result.failure.message) : undefined
}

const success = <A>(schema: Schema.Decoder<A>, value: Schema.Json): A | undefined => {
  const result = Schema.decodeUnknownResult(schema)(value)

  return Result.isSuccess(result) ? result.success : undefined
}

export interface DiagnosedConfig {
  readonly plugins: ReadonlyArray<PluginEntry>
  readonly pluginsInvalid: boolean
  readonly concurrency: Schema.Json | undefined
  readonly concurrencyInvalid: boolean
  readonly defaultHarness: string | undefined
  readonly defaultRuntime: string | undefined
  readonly providers: ProvidersConfig | undefined
  readonly providersProblem: string | undefined
  readonly codemode: CodemodeConfig | undefined
  readonly codemodeProblem: string | undefined
  readonly problems: ReadonlyArray<string>
}

const EMPTY: DiagnosedConfig = {
  plugins: [],
  pluginsInvalid: false,
  concurrency: undefined,
  concurrencyInvalid: false,
  defaultHarness: undefined,
  defaultRuntime: undefined,
  providers: undefined,
  providersProblem: undefined,
  codemode: undefined,
  codemodeProblem: undefined,
  problems: [],
}

interface ReadEntry {
  readonly entry: PluginEntry | undefined
  readonly problems: ReadonlyArray<string>
}

const entryOf = (value: Schema.Json, index: number): ReadEntry => {
  const label = `plugins[${index}]`

  if (Predicate.isString(value)) {
    const problem = failure(PluginTarget, value)

    return problem === undefined
      ? { entry: value, problems: [] }
      : { entry: undefined, problems: [`vibest.json ${label}: ${problem}`] }
  }

  if (!isRecord(value))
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

  const decoded = Schema.decodeUnknownResult(PluginObject)(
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

const settingOf = (
  value: Schema.Json | undefined,
  key: "defaultHarness" | "defaultRuntime",
  problems: Array<string>,
): string | undefined => {
  if (value === undefined) return undefined

  const decoded = success(Setting, value)

  if (decoded !== undefined) return decoded

  problems.push(`vibest.json ${key}: expected a non-empty string; it is not applied`)

  return undefined
}

const RENAMED_RUNTIME =
  'vibest.json key "runtime" is ignored; run vibest in the runtime\'s terminal, pass --runtime, or set "defaultRuntime" with vibest onboard'

export const diagnose = (raw: Schema.Json): DiagnosedConfig => {
  if (!isRecord(raw))
    return {
      ...EMPTY,
      pluginsInvalid: true,
      concurrencyInvalid: true,
      providersProblem: "vibest.json is not a JSON object, so its settings are not applied",
      codemodeProblem: "vibest.json is not a JSON object, so the codemode.vibest allowlist is not applied",
      problems: ["vibest.json is not a JSON object; the last valid plugins and concurrency are kept"],
    }

  const problems: Array<string> = []
  const plugins: Array<PluginEntry> = []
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

  let providers: ProvidersConfig | undefined
  let providersProblem: string | undefined

  if (raw.providers !== undefined) {
    if (!isRecord(raw.providers)) providersProblem = "vibest.json providers: expected an object; it is not applied"
    else {
      noteProviders(raw.providers, problems)

      const decoded = Schema.decodeUnknownResult(ProvidersConfig)(raw.providers)

      if (Result.isFailure(decoded)) providersProblem = `vibest.json providers: ${oneLine(decoded.failure.message)}`
      else providers = decoded.success
    }

    if (providersProblem !== undefined) problems.push(providersProblem)
  }

  let codemode: CodemodeConfig | undefined
  let codemodeProblem: string | undefined

  if (raw.codemode !== undefined) {
    if (!isRecord(raw.codemode))
      codemodeProblem = "vibest.json codemode: expected an object; the allowlist is not applied"
    else {
      for (const key of Object.keys(raw.codemode)) {
        if (key === "vibest") continue

        problems.push(`vibest.json codemode key "${key}" is unknown and ignored`)
      }

      const decoded = Schema.decodeUnknownResult(CodemodeConfig)({ vibest: raw.codemode.vibest })

      if (Result.isFailure(decoded))
        codemodeProblem = `vibest.json codemode: ${oneLine(decoded.failure.message)}; the allowlist is not applied`
      else codemode = decoded.success
    }

    if (codemodeProblem !== undefined) problems.push(codemodeProblem)
  }

  return {
    plugins,
    pluginsInvalid,
    concurrency,
    concurrencyInvalid,
    defaultHarness: settingOf(raw.defaultHarness, "defaultHarness", problems),
    defaultRuntime: settingOf(raw.defaultRuntime, "defaultRuntime", problems),
    providers,
    providersProblem,
    codemode,
    codemodeProblem,
    problems,
  }
}
