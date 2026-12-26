import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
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
export const CACHE_FILE = "models-dev.json"
export const Source = Context.Reference<string>("@vibest/ModelsDev/Source", { defaultValue: () => DEFAULT_SOURCE })

export const TTL = Duration.minutes(5)
export const RETRY_AFTER = Duration.seconds(30)

const TYPES = ["chat", "decision", "image", "video", "realtime", "embedding", "transcription"]
const SUBSCRIPTIONS = ["openai-codex", "openai-chatgpt"]

export const PROVIDER_VARIABLE = /\$\{([^}]+)\}/g
export const CREDENTIALS_FILE = "GOOGLE_APPLICATION_CREDENTIALS"

const KEY_VARIABLES: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["google-vertex", ["GOOGLE_VERTEX_API_KEY"]],
])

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
    DecisionPackages.ADDRESS_SETTINGS.has(chosen.entry) || !chosen.api.base_url ? undefined : chosen.api.base_url

  return { package: chosen.entry, baseURL, mediaInput: chosen.api.compatibility?.media_input }
}

const keyVariables = (env: ReadonlyArray<string>, models: ReadonlyArray<typeof SourceModel.Type>) => {
  if (env.length < 2) return env

  const inAddress = new Set(
    models
      .flatMap((model) => Object.values(model.api))
      .flatMap((api) => Option.getOrUndefined(decodeApi(api))?.base_url ?? [])
      .flatMap((address) => Array.from(address.matchAll(PROVIDER_VARIABLE), (match) => match[1])),
  )

  return env.filter((name) => !inAddress.has(name))
}

export const normalize = (raw: Readonly<Record<string, Schema.Json>>): Catalog =>
  new Map(
    Object.values(raw).flatMap((value) => {
      const provider = Option.getOrUndefined(decodeProvider(value))

      if (provider === undefined || SUBSCRIPTIONS.includes(provider.id)) return []

      const found = Object.values(provider.models).flatMap((entry) => Option.toArray(decodeModel(entry)))

      const models = found.flatMap((model) => {
        if (!TYPES.includes(model.type)) return []
        const decision = model.type === "decision" ? decisionRoute(model) : undefined

        return [[model.id, { id: model.id, name: model.name, type: model.type, decision }] as const]
      })

      const env = KEY_VARIABLES.get(provider.id) ?? keyVariables(provider.env, found)

      return [[provider.id, { id: provider.id, name: provider.name, env, models: new Map(models) }] as const]
    }),
  )

export interface Interface {
  readonly catalog: Effect.Effect<Catalog>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/ModelsDev") {}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const app = yield* App.Service
  const source = yield* Source

  const http = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      times: 2,
      schedule: Schedule.exponential(200).pipe(Schedule.jittered),
    }),
  )

  const file = path.join(layout.cache, CACHE_FILE)
  const lock = Semaphore.makeUnsafe(1)
  const retryAt = yield* Ref.make(0)

  const emptyCatalog: Catalog = new Map()

  const read = (body: string | undefined): Catalog =>
    body === undefined
      ? emptyCatalog
      : Option.match(decodeCatalogText(body), { onNone: (): Catalog => emptyCatalog, onSome: normalize })

  type StatKey = {
    readonly dev: bigint
    readonly ino: bigint | undefined
    readonly size: bigint
    readonly mtimeMs: number | undefined
  }

  type CachedFile = {
    readonly stat: StatKey
    readonly entry: typeof CacheEntry.Type | undefined
    readonly catalog: Catalog
  }

  let diskCache: CachedFile | undefined

  const statKeyOf = (info: FileSystem.File.Info): StatKey => ({
    dev: info.dev,
    ino: Option.getOrUndefined(info.ino),
    size: BigInt(info.size),
    mtimeMs: Option.getOrUndefined(info.mtime)?.getTime(),
  })

  const sameStat = (a: StatKey, b: StatKey) =>
    a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs

  const readCachedFile = Effect.gen(function* () {
    const info = yield* fs.stat(file).pipe(Effect.option)

    if (Option.isNone(info)) {
      diskCache = undefined

      return { entry: undefined, catalog: emptyCatalog }
    }

    const key = statKeyOf(info.value)

    if (diskCache !== undefined && sameStat(diskCache.stat, key)) {
      return { entry: diskCache.entry, catalog: diskCache.catalog }
    }

    const entry = Option.getOrUndefined(
      decodeCache(yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""))),
    )

    const catalog = read(entry?.body)
    diskCache = { stat: key, entry, catalog }

    return { entry, catalog }
  })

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

  const store = (entry: typeof CacheEntry.Type, parsedCatalog: Catalog) =>
    PrivateFile.writeAtomic(fs, path, file, JSON.stringify(entry)).pipe(
      Effect.andThen(
        fs.stat(file).pipe(
          Effect.tap((info) =>
            Effect.sync(() => {
              diskCache = { stat: statKeyOf(info), entry, catalog: parsedCatalog }
            }),
          ),
          Effect.ignore,
        ),
      ),
      Effect.catch((error) => Effect.logWarning("failed to cache the models.dev catalog", { error: error.message })),
    )

  const catalog = lock.withPermit(
    Effect.gen(function* () {
      const { entry: cached, catalog: cachedCatalog } = yield* readCachedFile

      const now = yield* Clock.currentTimeMillis
      const fresh = cached !== undefined && now - cached.updatedAt < Duration.toMillis(TTL)

      if (fresh || now < (yield* Ref.get(retryAt))) return cachedCatalog

      const fetched = yield* fetch(cached?.etag).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("failed to fetch the models.dev catalog", { error: String(error) }),
        ),
        Effect.option,
      )

      if (Option.isNone(fetched)) {
        yield* Ref.set(retryAt, now + Duration.toMillis(RETRY_AFTER))

        return cachedCatalog
      }

      if (Option.isNone(fetched.value)) {
        if (cached !== undefined) yield* store({ ...cached, updatedAt: now }, cachedCatalog)

        return cachedCatalog
      }

      const { text, etag } = fetched.value.value
      const raw = decodeCatalogText(text)

      if (Option.isNone(raw)) {
        yield* Effect.logWarning("ignored an unreadable models.dev catalog")
        yield* Ref.set(retryAt, now + Duration.toMillis(RETRY_AFTER))

        return cachedCatalog
      }

      const normalized = normalize(raw.value)
      yield* store({ updatedAt: now, etag, body: text }, normalized)

      return normalized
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
