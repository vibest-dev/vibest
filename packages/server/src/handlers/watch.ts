import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import type { WatchEvent, WatchSession } from "@vibest/protocol/schemas"
import { address } from "@vibest/schema/id"
import { Effect, Predicate, Stream } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as Listing from "../listing.ts"
import { Kind } from "../machine/kind.ts"
import { RemoteWatch } from "../machine/remote-watch.ts"
import { ListScope } from "../machine/remote.ts"
import { WatchFeed } from "../watch-feed.ts"
import * as CallerChecks from "./caller.ts"

const addressed = (session: WatchSession): WatchSession => ({
  ...session,
  to: session.to.map((ref) =>
    ref.machine === undefined ? ref : { ...ref, sessionId: address(ref.machine, ref.sessionId) },
  ),
})

export const WatchHandler = HttpApiBuilder.group(VibestApi, "server.watch", (handlers) =>
  Effect.gen(function* () {
    const { userOnly } = yield* CallerChecks.Service
    const { listed, watched, snapshotProjects } = yield* Listing.Service
    const watchFeed = yield* WatchFeed.Service
    const remoteWatch = yield* RemoteWatch.Service
    const { kind: machineKind } = yield* Kind.HostKind

    return handlers.handle("watch.subscribe", () =>
      Effect.gen(function* () {
        const caller = yield* Caller

        yield* userOnly("watch.subscribe")

        return Stream.unwrap(
          Effect.gen(function* () {
            const localChanges = yield* watchFeed.subscribe
            const sessionRows = yield* watched(yield* listed(ListScope.All(), false, true))
            const localProjects = yield* snapshotProjects(sessionRows)

            if (Predicate.isTagged(caller, "Remote")) {
              const snapshot: WatchEvent = Listing.watchEvent({
                type: "snapshot",
                projects: localProjects,
                sessions: sessionRows,
                machines: [],
                machineKind,
              })

              return Stream.concat(Stream.make(snapshot), localChanges)
            }

            const remoteChanges = yield* remoteWatch.subscribe
            const remote = yield* remoteWatch.snapshot

            const snapshot: WatchEvent = Listing.watchEvent({
              type: "snapshot",
              projects: [...localProjects, ...remote.projects],
              sessions: [...sessionRows.map(addressed), ...remote.sessions],
              machines: remote.machines,
              machineKind,
            })

            const ownChanges = localChanges.pipe(
              Stream.map((event) =>
                event.type === "session.updated"
                  ? Listing.watchEvent({ type: "session.updated", session: addressed(event.session) })
                  : event,
              ),
            )

            return Stream.concat(Stream.make(snapshot), Stream.merge(ownChanges, remoteChanges))
          }),
        )
      }),
    )
  }),
)
