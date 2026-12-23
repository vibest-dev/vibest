import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { FetchHttpClient, HttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"
import { SqlClient, type SqlError } from "effect/sql"

import type { DatabaseOpenFailed, SchemaMismatch } from "../database/schema.sql.ts"

export * as PlatformNode from "./platform.ts"

export const fileSystem = LayerNode.unbound(FileSystem.FileSystem)
export const path = LayerNode.unbound(Path.Path)
export const digest = LayerNode.unbound(Digest.Digest)
export const secureRandom = LayerNode.unbound(SecureRandom.SecureRandom)
export const childProcessSpawner = LayerNode.unbound(ChildProcessSpawner.ChildProcessSpawner)

export class SqlClientLayer extends Context.Service<
  SqlClientLayer,
  Layer.Layer<SqlClient.SqlClient, DatabaseOpenFailed | SchemaMismatch | SqlError.SqlError>
>()("@vibest/SqlClientLayer") {}

export const sqlClientLayer = LayerNode.unbound(SqlClientLayer)

export const sqlClient = LayerNode.make({
  service: SqlClient.SqlClient,
  layer: Layer.unwrap(Effect.map(SqlClientLayer, (layer) => layer)),
  deps: [sqlClientLayer],
})

export class SearchSqlLayer extends Context.Service<
  SearchSqlLayer,
  Layer.Layer<SqlClient.SqlClient, DatabaseOpenFailed | SqlError.SqlError>
>()("@vibest/SearchSqlLayer") {}

export const searchSqlLayer = LayerNode.unbound(SearchSqlLayer)

export const layout = LayerNode.unbound(Layout)
export const httpClient = LayerNode.make({ service: HttpClient.HttpClient, layer: FetchHttpClient.layer, deps: [] })
export const fetch = LayerNode.unbound(FetchHttpClient.Fetch)
