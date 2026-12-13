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
    const input = EventStream.onMachine(item, name)
    const localized: EventStream.Item = yield* Address.localized(sessionStore, name, EventStream.Item, input)

    if (localized.type !== "session.updated") return localized
    const [session] = yield* machines.viewSessions(name, [localized.data.session])

    return EventStream.onMachine(localized, name, session)
  })
