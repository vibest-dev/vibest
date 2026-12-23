import { BunFileSystem, BunPath, BunWorkerRunner } from "@effect/platform-bun"
import { SearchIndex } from "@vibest/core/search/search-index"
import { SearchStore } from "@vibest/core/search/store"
import { transcriptSteps } from "@vibest/plugin-builtins/transcripts"
import { Layout } from "@vibest/schema/layout"
import { Effect, Layer } from "effect"
import { RpcServer } from "effect/rpc"

import { SearchIndexRpcs } from "./search-index-rpcs.ts"
import { privateDatabase, sqliteFiles, sqliteLayer } from "./sqlite-file.bun.ts"

const handlers = SearchIndexRpcs.toLayer(
  Effect.gen(function* () {
    const index = yield* SearchIndex.Service

    return SearchIndexRpcs.of({
      known: ({ sessions }) => index.known(sessions),
      read: ({ sessionId, conversation }) => index.read(sessionId, conversation),
      newest: ({ query, sessions }) => index.newest(query, sessions),
    })
  }),
)

const database = Layer.unwrap(
  Effect.gen(function* () {
    const { searchDatabase } = yield* Layout
    yield* privateDatabase(searchDatabase)

    return sqliteLayer(searchDatabase, false)
  }),
)

const steps = Layer.effect(
  SearchIndex.Steps,
  Effect.map(transcriptSteps, (all) => (harness: string) => all.get(harness)),
)

const server = RpcServer.layer(SearchIndexRpcs).pipe(
  Layer.provide(handlers),
  Layer.provide(SearchIndex.layer),
  Layer.provide([SearchStore.layer, steps]),
  Layer.provide([database, sqliteFiles]),
  Layer.provide(Layout.layer),
  Layer.provide([BunFileSystem.layer, BunPath.layer]),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(BunWorkerRunner.layer),
)

Effect.runFork(Layer.launch(server))
