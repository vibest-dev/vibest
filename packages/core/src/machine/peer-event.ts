import { EventStream } from "@vibest/schema/event-stream"
import type { Machine } from "@vibest/schema/machine"
import { Effect } from "effect"

import type { SessionStore } from "../session/store.ts"
import { Address } from "./address.ts"
import type { Machines } from "./machines.ts"

export * as PeerEvent from "./peer-event.ts"

export const project = Effect.fn("PeerEvent.project")(function* (
  machines: Machines.Interface,
  sessionStore: Pick<SessionStore.Interface, "sessionParents">,
  name: Machine.Name,
  item: EventStream.Item,
) {
  const localized = yield* Address.localizedEvent(sessionStore, name, item)

  if (localized.type !== "session.updated") return EventStream.onMachine(localized, name)
  const [session] = yield* machines.viewSessions(name, [localized.data.session])

  return EventStream.onMachine(localized, name, session)
})
