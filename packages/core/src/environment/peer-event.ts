import type { Environment } from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { Effect } from "effect"

import type { Environments } from "./environments.ts"

export * as PeerEvent from "./peer-event.ts"

export const project = Effect.fn("PeerEvent.project")(function* (
  environments: Pick<Environments.Interface, "viewSessions">,
  environmentId: Environment.Id,
  item: EventStream.Item,
) {
  if (item.type !== "session.updated") return EventStream.onEnvironment(item, environmentId)
  const [session] = yield* environments.viewSessions(environmentId, [item.data.session])

  return EventStream.onEnvironment(item, environmentId, session)
})
