import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Clock,
  Config,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schedule,
  Schema,
  Semaphore,
} from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

import { App } from "../app.ts"
import { PlatformNode } from "../effect/platform.ts"
import { PrivateFile } from "../effect/private-file.ts"
import { DecisionPackages } from "./decision-packages.ts"

export * as ModelsDev from "./models-dev.ts"

export const DEFAULT_SOURCE = "https://models.opencode.ai"
export const SOURCE_ENV = "VIBEST_MODELS_URL"
export const CACHE_FILE = "models-dev.json"
export const TTL = Duration.minutes(5)

const TYPES = ["chat", "decision", "image", "video", "realtime", "embedding", "transcription"]
const SUBSCRIPTIONS = ["openai-codex", "openai-chatgpt"]

export const catalogPath = `/experimental/v2.0/api.json?type=${TYPES.join(",")}&include=${SUBSCRIPTIONS.join(",")}`

export interface DecisionRoute {
  readonly package: string
  readonly baseURL?: string | undefined
  readonly mediaInput?: string | undefined
}

export interface CatalogModel {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly family?: string | undefined
  readonly decision?: DecisionRoute | undefined
}

export interface CatalogProvider {
  readonly id: string
  readonly name: string
  readonly env: ReadonlyArray<string>
  readonly models: ReadonlyMap<string, CatalogModel>
}

export type Catalog = ReadonlyMap<string, CatalogProvider>

const SourceApi = Schema.Struct({
  base_url: Schema.optional(Schema.String),
  sdk: Schema.optional(Schema.Struct({ opencodeai: Schema.optional(Schema.String) })),
  compatibility: Schema.optional(Schema.Struct({ media_input: Schema.optional(Schema.String) })),
})

const SourceModel = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  name: Schema.String,
  family: Schema.optional(Schema.String),
  api: Schema.Record(Schema.String, Schema.Unknown),
  recommended_api: Schema.optional(Schema.Unknown),
})

const SourceProvider = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  env: Schema.Array(Schema.String),
  models: Schema.Record(Schema.String, Schema.Unknown),
})

const decodeApi = Schema.decodeUnknownOption(SourceApi)
const decodeModel = Schema.decodeUnknownOption(SourceModel)
const decodeProvider = Schema.decodeUnknownOption(SourceProvider)
const decodeCatalogText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))

const CacheEntry = Schema.Struct({
  updatedAt: Schema.Number,
  etag: Schema.optional(Schema.String),
  body: Schema.String,
})

const decodeCache = Schema.decodeUnknownOption(Schema.fromJsonString(CacheEntry))

const decisionRoute = (model: typeof SourceModel.Type): DecisionRoute | undefined => {
  const apis = Object.entries(model.api).flatMap(([protocol, value]) => {
    const api = Option.getOrUndefined(decodeApi(value))
    const entry = api?.sdk?.opencodeai === undefined ? undefined : DecisionPackages.packageName(api.sdk.opencodeai)

    return api !== undefined && entry !== undefined && DecisionPackages.loaders.has(entry)
      ? [{ protocol, api, entry }]
      : []
  })

  const chosen = apis.find((candidate) => candidate.protocol === model.recommended_api) ?? apis[0]

  if (chosen === undefined) return undefined

  const baseURL =
    DecisionPackages.BUILDS_OWN_URL.has(chosen.entry) || !chosen.api.base_url ? undefined : chosen.api.base_url

  return { package: chosen.entry, baseURL, mediaInput: chosen.api.compatibility?.media_input }
}

export const normalize = (raw: Readonly<Record<string, Schema.Json>>): Catalog =>
  new Map(
    Object.values(raw).flatMap((value) => {
      const provider = Option.getOrUndefined(decodeProvider(value))

      if (provider === undefined || SUBSCRIPTIONS.includes(provider.id)) return []

      const models = Object.values(provider.models).flatMap((entry) => {
        const model = Option.getOrUndefined(decodeModel(entry))

        if (model === undefined || !TYPES.includes(model.type)) return []
        const decision = model.type === "decision" ? decisionRoute(model) : undefined

        return [
          [model.id, { id: model.id, name: model.name, type: model.type, family: model.family, decision }] as const,
        ]
      })

      if (!models.some(([, model]) => model.decision !== undefined)) return []

      return [
        [provider.id, { id: provider.id, name: provider.name, env: provider.env, models: new Map(models) }] as const,
      ]
    }),
  )

export interface Interface {
  readonly catalog: Effect.Effect<Catalog>
}

export class Service extends Context.Service<Service, Interface>()("vibest/ModelsDev") {}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const app = yield* App.Service
  const source = yield* Config.String(SOURCE_ENV).pipe(Config.withDefault(DEFAULT_SOURCE), Effect.orDie)

  const http = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      times: 2,
      schedule: Schedule.exponential(200).pipe(Schedule.jittered),
    }),
  )

  const file = path.join(layout.home, "cache", CACHE_FILE)
  const lock = Semaphore.makeUnsafe(1)
  const parsed = new Map<string, Catalog>()

  const parse = (text: string): Catalog => {
    const known = parsed.get(text)

    if (known !== undefined) return known
    const catalog = Option.match(decodeCatalogText(text), { onNone: () => new Map(), onSome: normalize })
    parsed.clear()
    parsed.set(text, catalog)

    return catalog
  }

  const fetch = (etag: string | undefined) =>
    HttpClientRequest.get(`${source}${catalogPath}`).pipe(
      HttpClientRequest.setHeader("User-Agent", `vibest/${app.version}`),
      HttpClientRequest.setHeaders(etag === undefined ? {} : { "If-None-Match": etag }),
      http.execute,
      Effect.flatMap((response) =>
        etag !== undefined && response.status === 304
          ? Effect.succeed(Option.none<{ readonly text: string; readonly etag: string | undefined }>())
          : HttpClientResponse.filterStatusOk(response).pipe(
              Effect.flatMap((ok) => ok.text),
              Effect.map((text) => Option.some({ text, etag: response.headers.etag })),
            ),
      ),
      Effect.timeout("10 seconds"),
    )

  const store = (entry: typeof CacheEntry.Type) =>
    PrivateFile.writeAtomic(fs, path, file, JSON.stringify(entry)).pipe(
      Effect.catch((error) => Effect.logWarning("failed to cache the models.dev catalog", { error: error.message })),
    )

  const catalog = lock.withPermit(
    Effect.gen(function* () {
      const cached = Option.getOrUndefined(
        decodeCache(yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""))),
      )

      const now = yield* Clock.currentTimeMillis

      if (cached !== undefined && now - cached.updatedAt < Duration.toMillis(TTL)) return parse(cached.body)

      const fetched = yield* fetch(cached?.etag).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("failed to fetch the models.dev catalog", { error: String(error) }),
        ),
        Effect.option,
      )

      if (Option.isNone(fetched)) return cached === undefined ? new Map() : parse(cached.body)

      if (Option.isNone(fetched.value)) {
        if (cached !== undefined) yield* store({ ...cached, updatedAt: now })

        return cached === undefined ? new Map() : parse(cached.body)
      }

      const { text, etag } = fetched.value.value

      if (Option.isNone(decodeCatalogText(text))) {
        yield* Effect.logWarning("ignored an unreadable models.dev catalog")

        return cached === undefined ? new Map() : parse(cached.body)
      }

      yield* store({ updatedAt: now, etag, body: text })

      return parse(text)
    }),
  )

  return Service.of({ catalog })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path, PlatformNode.httpClient, App.node],
})
