import { BunWorker } from "@effect/platform-bun"
import { SearchIndex } from "@vibest/core/search/search-index"
import { Layout } from "@vibest/schema/layout"
import { Duration, Effect, Layer, RcRef } from "effect"
import { RpcClient } from "effect/rpc"
import { Worker as Workers } from "effect/workers"

import { SearchIndexRpcs } from "./search-index-rpcs.ts"

const WORKER = new URL("./search-index-worker.bun.ts", import.meta.url)

const IDLE = Duration.minutes(1)

const CALLS = 64

const spawnIn = (home: string) => () => {
  const worker = new Worker(WORKER, { smol: true, env: { ...process.env, VIBEST_HOME: home } })
  worker.addEventListener("close", () => Bun.gc(true))

  return worker
}

const connect = (home: string) =>
  RpcClient.make(SearchIndexRpcs).pipe(
    Effect.provideServiceEffect(RpcClient.Protocol, RpcClient.makeProtocolWorker({ size: 1, concurrency: CALLS })),
    Effect.provideService(Workers.CloseTimeout, Duration.zero),
    Effect.provide(BunWorker.layer(spawnIn(home))),
  )

type Client = Effect.Success<ReturnType<typeof connect>>

export const layer = Layer.effect(
  SearchIndex.Service,
  Effect.gen(function* () {
    const { home } = yield* Layout
    const shared = yield* RcRef.make({ acquire: connect(home), idleTimeToLive: IDLE })

    const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
      Effect.flatMap(RcRef.get(shared), use).pipe(Effect.scoped, Effect.orDie)

    return SearchIndex.Service.of({
      known: (sessions) => call((client) => client.known({ sessions })),
      read: (current, turns) => call((client) => client.read({ current, turns })),
      copies: (sessions) => call((client) => client.copies({ sessions })),
      newest: (query, sessions, among) => call((client) => client.newest({ query, sessions, among })),
    })
  }),
)
