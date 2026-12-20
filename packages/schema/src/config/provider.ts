import { ConfigProvider as Upstream } from "@opencode/schema/config/provider"
import { Schema, SchemaGetter, Struct } from "effect"

import { isJsonObject } from "../json.ts"

export * as ConfigProvider from "./provider.ts"

const modelSchema = Upstream.Info.fields.models.from.schema.value

const compatibilitySchema = modelSchema.fields.compatibility.from.schema

const appliedCompatibility = compatibilitySchema.mapFields(Struct.pick(["mediaInput"]))

const namedSettings = new Set(Object.keys(Upstream.Settings.schema.fields))

const passthroughSettings = (records: typeof Upstream.Settings.records) =>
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

const appliedProvider = Upstream.Info.mapFields((fields) => ({
  ...Struct.pick(fields, ["canonical", "name", "env", "package", "headers", "body"]),
  settings: Schema.optional(passthroughSettings(Upstream.Settings.records)),
  models: Schema.optional(Schema.Record(Schema.String, appliedModel)),
}))

export const Info = Schema.Record(Schema.String, appliedProvider)

export type Info = typeof Info.Type

const providerFields = new Set(Object.keys(Upstream.Info.fields))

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
  if (!isJsonObject(value)) return

  for (const key of Object.keys(value))
    if (namedSettings.has(key)) problems.push(fieldProblem(label, key, namedSettings))
}

export const notes = (value: Schema.JsonObject, problems: Array<string>) => {
  for (const [id, provider] of Object.entries(value)) {
    if (!isJsonObject(provider)) continue

    const label = `providers.${id}`

    for (const key of Object.keys(provider)) {
      if (note(label, key, providerFields, appliedProviderFields, problems)) continue

      if (key === "settings") noteSettings(provider.settings ?? null, `${label}.settings`, problems)
      else if (key === "models") {
        const modelsValue = provider.models

        if (modelsValue === undefined || !isJsonObject(modelsValue)) continue

        for (const [modelId, model] of Object.entries(modelsValue)) {
          if (model === undefined || !isJsonObject(model)) continue

          const modelLabel = `${label}.models.${modelId}`

          for (const modelKey of Object.keys(model)) {
            if (note(modelLabel, modelKey, modelFields, appliedModelFields, problems)) continue

            if (modelKey === "settings") noteSettings(model.settings ?? null, `${modelLabel}.settings`, problems)
            else if (modelKey === "compatibility") {
              const compatibility = model.compatibility

              if (compatibility === undefined || !isJsonObject(compatibility)) continue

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
