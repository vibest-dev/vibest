import type { AIError, DecisionModel, DecisionResponse } from "@opencode/ai/effect"
import type * as OpencodeAI from "@opencode/ai/effect"
import { InvalidRequest } from "@vibest/schema/error"
import {
  ConfigProvider,
  Generate as Schemas,
  type Model,
  ModelNotFound,
  Money,
  ProviderFailure,
  ProviderRequestFailed,
  type ServiceUnavailable,
  ModelUnsupported,
} from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, Layer, Option, Predicate, Schema, Struct } from "effect"

import { Secret } from "../secret/secret.ts"
import { Credential } from "./credential.ts"
import { DecisionPackages } from "./decision-packages.ts"
import { ModelsDev } from "./models-dev.ts"
import { Provider } from "./provider.ts"
import { Retry } from "./retry.ts"

export * as Generate from "./generate.ts"

export type Error = ModelNotFound | ModelUnsupported | InvalidRequest | ProviderRequestFailed | ServiceUnavailable

export interface Interface {
  readonly decisions: (input: Schemas.DecisionRequest) => Effect.Effect<Schemas.DecisionResult, Error>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Generate") {}

const PROVIDER_SETTINGS = new Set(Object.keys(ConfigProvider.Settings.schema.fields))

const CREDENTIAL_SETTINGS = ["accessToken", "apiKey", "authToken"]

const NO_CATALOG: ModelsDev.Catalog = new Map()

const decodeJson = Schema.decodeUnknownOption(Schema.Json)
const decodeString = Schema.decodeUnknownOption(Schema.String)
const decodeMediaInput = Schema.decodeUnknownOption(Schema.Literals(["assets", "state", "root"]))

const nativeSettings = (...layers: ReadonlyArray<ConfigProvider.Settings | undefined>): Schema.JsonObject =>
  Object.fromEntries(
    layers
      .flatMap((layer) => Object.entries(layer ?? {}))
      .flatMap(([key, value]) => {
        const json = PROVIDER_SETTINGS.has(key) ? undefined : Option.getOrUndefined(decodeJson(value))

        return json === undefined ? [] : [[key, json] as const]
      }),
  )

const hasCredential = (settings: Schema.JsonObject) =>
  CREDENTIAL_SETTINGS.some((name) => Option.exists(decodeString(settings[name]), (value) => value !== ""))

const plainJson = (metadata: NonNullable<DecisionResponse["native"]>): Schema.JsonObject =>
  Option.getOrElse(decodeJsonObject(JSON.parse(JSON.stringify(metadata))), (): Schema.JsonObject => ({}))

const decodeJsonObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))

const mergeHeaders = (...sets: ReadonlyArray<Readonly<Record<string, string>> | undefined>) => {
  const merged = new Map<string, readonly [string, string]>()

  for (const set of sets)
    for (const [name, value] of Object.entries(set ?? {})) merged.set(name.toLowerCase(), [name, value])

  return merged.size === 0 ? undefined : Object.fromEntries(merged.values())
}

const label = (ref: Model.Ref) => `${ref.providerID}/${ref.id}`

const notFound = (ref: Model.Ref) =>
  new ModelNotFound({ providerId: ref.providerID, modelId: ref.id, message: `Model not found: ${label(ref)}` })

const unsupported = (ref: Model.Ref, message: string) =>
  new ModelUnsupported({ providerId: ref.providerID, modelId: ref.id, capability: "decision", message })

const providerFailure = {
  InvalidRequest: "invalid_request",
  ContextOverflow: "invalid_request",
  PayloadTooLarge: "invalid_request",
  MediaLimit: "invalid_request",
  InvalidReasoning: "invalid_request",
  Authentication: "authentication",
  RateLimit: "rate_limit",
  QuotaExceeded: "rate_limit",
  ContentFilter: "content_filter",
  Provider: "provider",
  Network: "provider",
  InvalidOutput: "provider",
  Timeout: "provider",
  Incomplete: "provider",
  JobIncomplete: "provider",
} satisfies Record<
  Exclude<AIError["reason"]["_tag"], "Unsupported" | "ProviderConfiguration">,
  typeof ProviderFailure.Type
>

const providerError = (ref: Model.Ref, error: AIError) => {
  const reason = error.reason

  if (Predicate.isTagged(reason, "Unsupported") || Predicate.isTagged(reason, "ProviderConfiguration"))
    return new InvalidRequest({ message: reason.message })
  const failure = providerFailure[reason._tag]

  if (failure === "invalid_request" && reason.http === undefined) return new InvalidRequest({ message: reason.message })
  const status = reason.http?.status
  const overloaded = Predicate.isTagged(reason, "Provider") && (status === 503 || status === 529)

  return new ProviderRequestFailed({
    providerId: ref.providerID,
    reason: overloaded ? "overloaded" : failure,
    message: reason.message,
    status,
    retryAfterMs: "retryAfterMs" in reason ? reason.retryAfterMs : undefined,
  })
}

export type AILayer = (sdk: typeof OpencodeAI) => typeof OpencodeAI.AI.layerFetch

export const make = (aiLayer: AILayer) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope

    const loadSdk = yield* Effect.cached(
      Effect.gen(function* () {
        const sdk = yield* Effect.promise(() => import("@opencode/ai/effect"))

        return { sdk, ai: yield* Layer.buildWithScope(aiLayer(sdk), scope) }
      }),
    )

    const provider = yield* Provider.Service
    const modelsDev = yield* ModelsDev.Service
    const credentials = yield* Credential.Service
    const secrets = yield* Secret.Service

    const envValue = (names: ReadonlyArray<string>) =>
      Effect.forEach(names, (name) => Config.String(name).pipe(Config.option, Effect.orElseSucceed(Option.none))).pipe(
        Effect.map(
          (values) => values.flatMap((value) => (Option.isSome(value) && value.value !== "" ? [value.value] : []))[0],
        ),
      )

    const apiKey = Effect.fn("Generate.apiKey")(function* (
      providerID: string,
      item: ConfigProvider.Info | undefined,
      catalog: ModelsDev.Interface["catalog"],
    ) {
      const active = (yield* credentials.list).find((entry) => entry.integrationID === providerID && entry.active)

      if (active?.value.type === "key") return active.value.key

      return yield* envValue(Provider.keyVariables(providerID, item, yield* catalog))
    })

    const runtimeInfo = Effect.fn("Generate.runtimeInfo")(function* (ref: Model.Ref) {
      const item = (yield* provider.configured)[ref.providerID]
      const config = item?.models?.[ref.id]
      const complete = config?.type === "decision" && (config.package ?? item?.package) !== undefined
      const catalog = yield* Effect.cached(modelsDev.catalog)
      const source = complete ? undefined : (yield* catalog).get(item?.canonical ?? ref.providerID)
      const base = source?.models.get(config?.modelID ?? ref.id) ?? source?.models.get(ref.id)

      if ((config === undefined && base === undefined) || config?.disabled === true) return yield* notFound(ref)
      const entry = DecisionPackages.packageName(config?.package ?? item?.package ?? base?.decision?.package ?? "")
      const settings = nativeSettings({ baseURL: base?.decision?.baseURL }, item?.settings, config?.settings)
      const namesOwnKey = item?.env !== undefined || (complete && hasCredential(settings))
      const key = yield* apiKey(ref.providerID, item, namesOwnKey ? Effect.succeed(NO_CATALOG) : catalog)

      if (item === undefined && key === undefined && !DecisionPackages.usesMachineCredentials(entry))
        return yield* notFound(ref)

      return {
        key,
        modelID: config?.modelID ?? ref.id,
        type: config?.type ?? base?.type ?? "chat",
        package: entry,
        canonical: item?.canonical,
        settings: settings.apiKey === "" ? Struct.omit(settings, ["apiKey"]) : settings,
        headers: mergeHeaders(item?.headers, config?.headers),
        body: item?.body === undefined && config?.body === undefined ? undefined : { ...item?.body, ...config?.body },
        mediaInput: Option.getOrUndefined(
          decodeMediaInput(config?.compatibility?.mediaInput ?? base?.decision?.mediaInput),
        ),
      }
    })

    const expandBaseURL = Effect.fn("Generate.expandBaseURL")(function* (ref: Model.Ref, settings: Schema.JsonObject) {
      const baseURL = Option.getOrUndefined(decodeString(settings.baseURL))

      if (baseURL === undefined || !baseURL.includes("${")) return settings
      const names = [...new Set(Array.from(baseURL.matchAll(ModelsDev.PROVIDER_VARIABLE), (match) => match[1] ?? ""))]
      const region = Option.getOrUndefined(decodeString(settings.region))

      const values = new Map(
        yield* Effect.forEach(names, (name) =>
          (name === "AWS_REGION" && region !== undefined
            ? Effect.succeed(region)
            : Config.String(name).pipe(
                Config.option,
                Effect.orElseSucceed(Option.none),
                Effect.map(Option.getOrUndefined),
              )
          ).pipe(Effect.map((value) => [name, value] as const)),
        ),
      )

      const missing = names.filter((name) => values.get(name) === undefined)

      if (missing.length > 0)
        return yield* new InvalidRequest({
          message: `Cannot initialize ${label(ref)}: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} required to resolve the provider endpoint`,
          field: "model",
        })

      return {
        ...settings,
        baseURL: baseURL.replace(ModelsDev.PROVIDER_VARIABLE, (_, name: string) => values.get(name) ?? ""),
      }
    })

    const addressSettings = (name: string) =>
      Effect.forEach(Object.entries(DecisionPackages.ADDRESS_SETTINGS.get(name) ?? {}), ([setting, variables]) =>
        envValue(variables).pipe(Effect.map((value) => (value === undefined ? [] : [[setting, value] as const]))),
      ).pipe(Effect.map((found): Schema.JsonObject => Object.fromEntries(found.flat())))

    const withSecrets = <R extends Readonly<Record<string, unknown>>>(record: R) =>
      Effect.forEach(
        Object.entries(record),
        ([name, value]): Effect.Effect<readonly [string, unknown], InvalidRequest | ServiceUnavailable> =>
          Predicate.isString(value)
            ? secrets.resolve(value).pipe(Effect.map((resolved) => [name, resolved] as const))
            : Effect.succeed([name, value] as const),
      ).pipe(Effect.map((entries): R => ({ ...record, ...Object.fromEntries(entries) })))

    const resolve = Effect.fn("Generate.resolve")(function* (ref: Model.Ref) {
      const runtime = yield* runtimeInfo(ref)

      if (runtime.type !== "decision")
        return yield* unsupported(ref, `${label(ref)} is a ${runtime.type} model, not a decision model`)
      const load = DecisionPackages.loaders.get(runtime.package)

      const noRoute = unsupported(
        ref,
        `${label(ref)} has no decision API vibest can call (package ${runtime.package === "" ? "unknown" : runtime.package})`,
      )

      if (load === undefined) return yield* noRoute
      const prepared = yield* expandBaseURL(ref, runtime.settings).pipe(Effect.flatMap(withSecrets))
      const fromEnv = yield* addressSettings(runtime.package)
      const headers = runtime.headers === undefined ? undefined : yield* withSecrets(runtime.headers)

      const settings: DecisionPackages.Settings = {
        ...DecisionPackages.withoutKey(runtime.package),
        ...fromEnv,
        ...(runtime.key === undefined ? prepared : Struct.omit(prepared, CREDENTIAL_SETTINGS)),
        ...(runtime.canonical !== undefined && { provider: runtime.canonical }),
        ...(headers !== undefined && { headers }),
        ...(runtime.body !== undefined && { body: runtime.body }),
        ...(runtime.key !== undefined && { apiKey: runtime.key }),
      }

      const invalid = (cause: unknown) =>
        new InvalidRequest({
          message: cause instanceof globalThis.Error ? cause.message : String(cause),
          field: "model",
        })

      const module = yield* Effect.tryPromise({ try: load, catch: invalid })
      const { sdk } = yield* loadSdk

      const isDecisionModel = (value: unknown): value is DecisionModel => Schema.is(sdk.DecisionModelSchema)(value)

      const built = yield* Effect.try({
        try: () => DecisionPackages.construct(module, runtime.modelID, settings, isDecisionModel),
        catch: invalid,
      })

      if (built === undefined) return yield* noRoute

      return runtime.mediaInput === undefined
        ? built
        : { ...built, compatibility: { ...built.compatibility, mediaInput: runtime.mediaInput } }
    })

    const decisions = Effect.fn("Generate.decisions")(function* (input: Schemas.DecisionRequest) {
      if (new Set(input.questions.map((question) => question.name)).size !== input.questions.length)
        return yield* new InvalidRequest({ message: "Decision question names must be unique", field: "questions" })

      const model = yield* resolve(input.model)
      const { sdk, ai } = yield* loadSdk

      const response = yield* sdk.ai.decision
        .generate({
          model,
          input: input.input.map((part) =>
            part.type === "file"
              ? { type: "media" as const, media: sdk.Media.base64(part.data, part.mime), filename: part.name }
              : part,
          ),
          questions: input.questions,
        })
        .pipe(
          Effect.provide(ai),
          Retry.retryOneShot,
          Effect.mapError((error) => providerError(input.model, error)),
        )

      const usage = response.usage
      const counted = usage?.inputTokens !== undefined || usage?.outputTokens !== undefined

      return {
        answers: response.answers,
        cost: usage?.cost?.source === "provider" ? Money.USD.make(usage.cost.usd) : undefined,
        tokens: counted ? { input: usage?.inputTokens, output: usage?.outputTokens } : undefined,
        native: response.native === undefined ? undefined : plainJson(response.native),
      } satisfies Schemas.DecisionResult
    })

    return Service.of({ decisions })
  })

export const layer = Layer.effect(
  Service,
  make((sdk) => sdk.AI.layerFetch),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Provider.node, ModelsDev.node, Credential.node, Secret.node],
})
