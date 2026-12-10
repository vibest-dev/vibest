import { VibestApi } from "@vibest/protocol/api"
import { WatchLagged } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Effect, Predicate, Stream } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { RemoteWatch } from "../machine/remote-watch.ts"
import { sseResponse } from "../sse.ts"
import { frame, WatchFeed } from "../watch-feed.ts"
import * as CallerChecks from "./caller.ts"

const watchResponse = sseResponse(WatchLagged)

export const WatchHandler = HttpApiBuilder.group(VibestApi, "server.watch", (handlers) =>
  Effect.gen(function* () {
    const { userOnly } = yield* CallerChecks.Service
    const watchFeed = yield* WatchFeed.Service
    const remoteWatch = yield* RemoteWatch.Service

    return handlers.handleRaw("watch.subscribe", () =>
      Effect.gen(function* () {
        const caller = yield* Caller

        yield* userOnly("watch.subscribe")

        const frames = Stream.unwrap(
          Effect.gen(function* () {
            if (Predicate.isTagged(caller, "Remote")) return yield* watchFeed.subscribe({ user: false })

            const remoteChanges = yield* remoteWatch.subscribe
            const remote = yield* remoteWatch.snapshot

            const local = yield* watchFeed.subscribe({
              user: true,
              extend: (snapshot) => ({
                ...snapshot,
                projects: [...snapshot.projects, ...remote.projects],
                sessions: [...snapshot.sessions, ...remote.sessions],
                machines: remote.machines,
              }),
            })

            return Stream.merge(local, remoteChanges.pipe(Stream.map(frame)))
          }),
        )

        return watchResponse(frames)
      }),
    )
  }),
)
