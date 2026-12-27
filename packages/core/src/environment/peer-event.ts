import type { Environment } from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { Effect } from "effect"

import type { Environments } from "./environments.ts"

export * as PeerEvent from "./peer-event.ts"

export const project = Effect.fn("PeerEvent.project")(function* (
  environments: Pick<Environments.Interface, "viewSessions">,
  environmentId: Environment.Id,
  items: ReadonlyArray<EventStream.Item>,
) {
  const sessions = items.flatMap((item) => (item.type === "session.updated" ? [item.data.session] : []))
  const views = (sessions.length === 0 ? [] : yield* environments.viewSessions(environmentId, sessions)).values()

  return items.map((item) =>
    item.type === "session.updated"
      ? EventStream.onEnvironment(item, environmentId, views.next().value)
      : EventStream.onEnvironment(item, environmentId),
  )
})
