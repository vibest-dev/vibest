import { createMemoryHistory } from "@tanstack/react-router"
import { render } from "@testing-library/react"
import type { EventStream } from "@vibest/schema/event-stream"
import { Cause, Effect, Layer, ManagedRuntime, Predicate, Queue, Stream } from "effect"
import { type HttpBody, HttpClient, HttpClientResponse, UrlParams } from "effect/http"

import { type AppServices, clientLayer, LiveEvents, promiseApi, SignedOut } from "../src/api.ts"
import { App, createAppRouter, newQueryClient } from "../src/app.tsx"
import { LiveStore } from "../src/live.ts"
import { invalidateFor } from "../src/queries.ts"
import { recorded } from "./fixtures.ts"

export interface Call {
  readonly route: string
  readonly search: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

const bodyOf = (body: HttpBody.HttpBody) =>
  Predicate.isTagged(body, "Uint8Array") ? JSON.parse(new TextDecoder().decode(body.body)) : null

export const mount = (path: string, answers = recorded()) => {
  const calls: Call[] = []
  const connections: Queue.Queue<EventStream.Item, Cause.Done | Error>[] = []
  const status = { code: 200 }

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url, "http://127.0.0.1")
      const query = UrlParams.toString(request.urlParams)
      const route = `${request.method} ${url.pathname}`

      url.search = query

      calls.push({ route, search: url.search, headers: request.headers, body: bodyOf(request.body) })
      const answer = answers.get(route + url.search) ?? answers.get(route)

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(answer ?? { message: `no recorded answer for ${route}` }), {
          status: status.code === 200 && answer === undefined ? 404 : status.code,
          headers: { "content-type": "application/json" },
        }),
      )
    }),
  )

  const events = Layer.succeed(LiveEvents, {
    subscribe: Stream.unwrap(
      Effect.map(Queue.unbounded<EventStream.Item, Cause.Done | Error>(), (queue) => {
        connections.push(queue)

        return Stream.fromQueue(queue)
      }),
    ),
  })

  const client = clientLayer.pipe(
    Layer.provide([
      Layer.succeed(HttpClient.HttpClient, http),
      Layer.succeed(SignedOut, { expired: () => live.signedOut() }),
    ]),
  )

  const runtime = ManagedRuntime.make<AppServices, never>(Layer.merge(client, events))
  const api = promiseApi(runtime)
  const queryClient = newQueryClient()
  const live = new LiveStore(api, invalidateFor(queryClient), 10)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))

  void live.start()

  const view = render(<App queryClient={queryClient} router={router} services={{ api, live }} />)

  const latest = () => connections.at(-1)

  return {
    view,
    calls,
    status,
    live,
    connections,
    push: (item: EventStream.Item) => runtime.runSync(Queue.offer(latest()!, item)),
    drop: () => runtime.runSync(Queue.fail(latest()!, new Error("EventDeliveryFailed"))),
    done: async () => {
      view.unmount()
      live.stop()
      await runtime.dispose()
    },
  }
}
