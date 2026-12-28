import { VibestApi } from "@vibest/protocol/api"
import { EventDeliveryFailed, Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Deferred, Effect, Predicate, Stream } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Relay } from "../environment/relay.ts"
import { EventFeed } from "../event-feed.ts"
import { sseResponse } from "../sse.ts"

const eventResponse = sseResponse(EventDeliveryFailed)

export const EventHandler = HttpApiBuilder.group(VibestApi, "server.event", (handlers) =>
  Effect.gen(function* () {
    const feed = yield* EventFeed.Service
    const relay = yield* Relay.Service

    return handlers.handleRaw("event.subscribe", ({ query }) =>
      Effect.gen(function* () {
        const caller = yield* Caller
        const { types, sessionId } = query

        if (Predicate.isTagged(caller, "Remote") && caller.sessionId !== undefined)
          return yield* new Forbidden({
            method: "event.subscribe",
            message: "event.subscribe from a session reads its own project's stream on the environment that runs it",
          })

        const frames = Stream.unwrap(
          Effect.gen(function* () {
            if (Predicate.isTagged(caller, "Session"))
              return yield* feed.subscribe({ types, sessionId, project: caller.projectId })

            if (sessionId !== undefined || Predicate.isTagged(caller, "Remote"))
              return yield* feed.subscribe({ types, sessionId, relayed: Predicate.isTagged(caller, "Remote") })

            const relayed = yield* relay.open(feed.item, types)
            const local = yield* feed.subscribe({ types })
            const connected = yield* Deferred.make<void>()

            return Stream.merge(
              local.pipe(Stream.tap(() => Deferred.succeed(connected, undefined))),
              Stream.unwrap(Effect.as(Deferred.await(connected), relayed)),
            )
          }),
        )

        return eventResponse(frames)
      }),
    )
  }),
)
