import { BunFileSystem, BunPath, BunWorkerRunner } from "@effect/platform-bun"
import { SearchIndex } from "@vibest/core/search/search-index"
import { SearchStore } from "@vibest/core/search/store"
import { transcriptRecords } from "@vibest/plugin-builtins/transcripts"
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
      read: ({ current, turns }) =>
        Effect.ensuring(
          index.read(current, turns),
          Effect.sync(() => {
            if (process.env.BENCH_GC === "1") Bun.gc(true)
          }),
        ),
      copies: ({ sessions }) => index.copies(sessions),
      newest: ({ query, sessions, among }) => index.newest(query, sessions, among),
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

const records = Layer.effect(
  SearchIndex.Records,
  Effect.map(transcriptRecords, (all) => (harness: string) => all.get(harness)),
)

const server = RpcServer.layer(SearchIndexRpcs).pipe(
  Layer.provide(handlers),
  Layer.provide(SearchIndex.layer),
  Layer.provide([SearchStore.layer, records]),
  Layer.provide([database, sqliteFiles]),
  Layer.provide(Layout.layer),
  Layer.provide([BunFileSystem.layer, BunPath.layer]),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(BunWorkerRunner.layer),
)

void Effect.runPromise(Layer.launch(server))
