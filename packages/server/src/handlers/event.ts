import { VibestApi } from "@vibest/protocol/api"
import { EventDeliveryFailed } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Deferred, Effect, Predicate, Stream } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { EventFeed } from "../event-feed.ts"
import { Relay } from "../machine/relay.ts"
import { sseResponse } from "../sse.ts"
import * as CallerChecks from "./caller.ts"

const eventResponse = sseResponse(EventDeliveryFailed)

export const EventHandler = HttpApiBuilder.group(VibestApi, "server.event", (handlers) =>
  Effect.gen(function* () {
    const { userOnly } = yield* CallerChecks.Service
    const feed = yield* EventFeed.Service
    const relay = yield* Relay.Service

    return handlers.handleRaw("event.subscribe", ({ query }) =>
      Effect.gen(function* () {
        const caller = yield* Caller
        const types = query.types

        yield* userOnly("event.subscribe")

        const frames = Stream.unwrap(
          Effect.gen(function* () {
            if (Predicate.isTagged(caller, "Remote")) return yield* feed.subscribe({ user: false, types })

            const relayed = yield* relay.open(feed.item, types)
            const local = yield* feed.subscribe({ user: true, types })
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
