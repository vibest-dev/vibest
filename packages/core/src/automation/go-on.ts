import { Session as SessionSchema } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Effect, Layer, Stream } from "effect"

import { Bus } from "../bus.ts"
import { goesOnAt } from "../database/rows.ts"
import { logFailure } from "../reactor.ts"
import { SessionStore } from "../session/store.ts"
import { AutomationService } from "./service.ts"

export * as GoOn from "./go-on.ts"

export const PROMPT = "The usage limit has reset. Go on where you stopped, unless you already did."

export const node = LayerNode.make({
  name: "@vibest/GoOn",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const automations = yield* AutomationService.Service
      const sessionStore = yield* SessionStore.Service

      const planned = (id: SessionSchema.Id) =>
        Effect.map(automations.list({ status: "active" }), (all) =>
          all.filter(
            (each) =>
              each.trigger.type === "at" &&
              each.action.type === "prompt" &&
              each.action.prompt === PROMPT &&
              each.target?.type === "send" &&
              each.target.sessionId === SessionSchema.Selector.make(id),
          ),
        )

      const plan = Effect.fnUntraced(function* (id: SessionSchema.Id, resetAt: number | undefined) {
        const at = goesOnAt(resetAt, yield* Clock.currentTimeMillis)
        const session = yield* sessionStore.getSession(id)

        if (at === undefined || session === undefined || (yield* planned(id)).length > 0) return

        yield* automations.create({
          projectId: session.projectId,
          actor: { type: "session", environmentId: sessionStore.environmentId, sessionId: id },
          name: `Go on at the reset: ${session.title || id}`,
          trigger: { type: "at", at: new Date(at).toISOString() },
          action: { type: "prompt", prompt: PROMPT },
          target: { type: "send", sessionId: SessionSchema.Selector.make(id) },
        })
      })

      const drop = Effect.fnUntraced(function* (id: SessionSchema.Id) {
        const now = yield* Clock.currentTimeMillis

        for (const { automationId, nextDueAt } of yield* planned(id))
          if (nextDueAt !== undefined && nextDueAt > now) yield* automations.remove(automationId)
      })

      const events = yield* bus.subscribe([SessionEvent.ExecutionFailed, SessionEvent.ExecutionStarted])

      yield* Stream.fromSubscription(events).pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            const id = SessionSchema.Id.make(event.data.sessionId)

            if (event.type === "session.execution.started") yield* drop(id)
            else if (event.data.failure.kind === "limit") yield* plan(id, event.data.failure.resetAt)
          }).pipe(logFailure(`go on ${event.data.sessionId}`)),
        ),
        Effect.forkScoped,
      )
    }),
  ),
  deps: [Bus.node, AutomationService.node, SessionStore.node],
})
