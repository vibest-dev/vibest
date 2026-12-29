import { createMemoryHistory } from "@tanstack/react-router"
import { configure, render } from "@testing-library/react"
import { type AppServices, clientLayer, LiveEvents, promiseApi, SignedOut } from "@vibest/app-api/api"
import { newQueryClient } from "@vibest/app-api/context"
import { LiveStore } from "@vibest/app-api/live"
import { invalidateFor } from "@vibest/app-api/queries"
import type { EventStream } from "@vibest/schema/event-stream"
import { Cause, type Duration, Effect, Layer, ManagedRuntime, Predicate, Queue, Stream } from "effect"
import { type HttpBody, HttpClient, HttpClientResponse, UrlParams } from "effect/http"

import { App, createAppRouter, toasts } from "../src/app.tsx"
import { messageUpdated, recorded } from "./fixtures.ts"

configure({ asyncUtilTimeout: 5_000 })

export interface Call {
  readonly route: string
  readonly search: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

const bodyOf = (body: HttpBody.HttpBody) =>
  Predicate.isTagged(body, "Uint8Array") ? JSON.parse(new TextDecoder().decode(body.body)) : null

export const NO_CONTENT = {}

export interface MountOptions {
  readonly hangs?: (call: Call) => boolean
  readonly readTimeout?: Duration.Input
  readonly dropUnused?: boolean
}

export const mount = (path: string, answers = recorded(), options: MountOptions = {}) => {
  const calls: Call[] = []
  const hanging = { now: 0, most: 0, ended: 0 }
  const connections: Queue.Queue<EventStream.Item, Cause.Done | Error>[] = []
  const conversations = new Map<string, Queue.Queue<EventStream.Item, Cause.Done | Error>>()
  const status = { code: 200 }

  const http = HttpClient.make((request) =>
    Effect.suspend(() => {
      const url = new URL(request.url, "http://127.0.0.1")
      const route = `${request.method} ${url.pathname}`

      url.search = UrlParams.toString(request.urlParams)

      const call = { route, search: url.search, headers: request.headers, body: bodyOf(request.body) }

      calls.push(call)

      if (options.hangs?.(call)) {
        hanging.now += 1
        hanging.most = Math.max(hanging.most, hanging.now)

        return Effect.onInterrupt(Effect.never, () =>
          Effect.sync(() => {
            hanging.now -= 1
            hanging.ended += 1
          }),
        )
      }

      const environment = request.headers["vibest-environment-id"]

      const answer =
        answers.get(route + url.search) ??
        answers.get(`${route}#${request.headers["vibest-project-id"]}`) ??
        answers.get(`${route}@${environment}`) ??
        answers.get(route)

      if (answer instanceof Response) return Effect.succeed(HttpClientResponse.fromWeb(request, answer.clone()))

      if (answer === NO_CONTENT)
        return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 200 })))

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(answer ?? { message: `no recorded answer for ${route}` }), {
            status: status.code === 200 && answer === undefined ? 404 : status.code,
            headers: { "content-type": "application/json" },
          }),
        ),
      )
    }),
  )

  const events = Layer.succeed(LiveEvents, {
    subscribe: (session) =>
      Stream.unwrap(
        Effect.map(Queue.unbounded<EventStream.Item, Cause.Done | Error>(), (queue) => {
          if (session === undefined) connections.push(queue)
          else conversations.set(session.sessionId, queue)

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
  const api = promiseApi(runtime, options.readTimeout)
  const queryClient = newQueryClient()

  if (options.dropUnused)
    queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: 0 } })

  const live = new LiveStore(api, 10)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))

  live.events.on(invalidateFor(queryClient))

  void live.start()

  const view = render(<App queryClient={queryClient} router={router} services={{ api, live, notify: toasts }} />)

  const latest = () => connections.at(-1)

  return {
    view,
    calls,
    router,
    hanging,
    status,
    live,
    connections,
    push: (item: EventStream.Item) => runtime.runSync(Queue.offer(latest()!, item)),
    messagesChanged: (sessionId: string, n: number) =>
      runtime.runSync(Queue.offer(conversations.get(sessionId)!, messageUpdated(n, sessionId))),
    drop: () => runtime.runSync(Queue.fail(latest()!, new Error("EventDeliveryFailed"))),
    done: async () => {
      view.unmount()
      live.stop()
      await runtime.dispose()
    },
  }
}
