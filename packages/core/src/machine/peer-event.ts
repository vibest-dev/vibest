import { EventStream } from "@vibest/schema/event-stream"
import { Effect } from "effect"

import type { SessionStore } from "../session/store.ts"
import { Address } from "./address.ts"
import type { Machines } from "./machines.ts"

export * as PeerEvent from "./peer-event.ts"

export const project = (
  machines: Machines.Interface,
  sessionStore: Pick<SessionStore.Interface, "sessionParents">,
  name: string,
  item: EventStream.Item,
): Effect.Effect<EventStream.Item> =>
  Effect.gen(function* () {
    const viewed =
      item.type === "session.updated"
        ? yield* Effect.map(machines.viewSessions(name, [item.data.session]), ([session]) =>
            EventStream.onMachine(item, name, session),
          )
        : EventStream.onMachine(item, name)

    return yield* Address.localized(sessionStore, name, EventStream.Item, viewed)
  })
