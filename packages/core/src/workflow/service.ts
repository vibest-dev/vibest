import { SessionEvent } from "@vibest/schema/session-event"
import { Workflow } from "@vibest/schema/workflow"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { Bus } from "../bus.ts"
import { InboxStore } from "../inbox/store.ts"
import * as Reactor from "../reactor.ts"
import { encode } from "./output.ts"
import type { OpenStep } from "./sql.ts"
import { WorkflowStore } from "./store.ts"

const reminder = (step: OpenStep) =>
  `The workflow still waits for your output: vibest workflow submit '${step.outputSchema === null ? "<text>" : "<json>"}'. If you are waiting for something, end your turn and submit it later.`

export const make = Effect.gen(function* () {
  const store = yield* WorkflowStore.Service
  const inboxStore = yield* InboxStore.Service
  const reactor = yield* Reactor.make

  yield* reactor.on([SessionEvent.ExecutionCompleted], ({ data: { sessionId, executionId } }) =>
    Effect.gen(function* () {
      const step = yield* store.openStep(sessionId)

      if (step === undefined || step.executionId === null || step.executionId > executionId) return
      yield* inboxStore.sendOnce(sessionId, reminder(step), { type: "vibest" }, `${step.id}:reminder`)
    }),
  )

  const submit = Effect.fn("Workflow.submit")(function* (sessionId: string, output: string) {
    const step = yield* store.openStep(sessionId)

    if (step === undefined) return yield* new Workflow.NoOpenWorkflowStep({})
    yield* store.endStep(step.id, { status: "completed", output: yield* encode(step.outputSchema, output) })
  })

  return { submit }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Workflow") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, InboxStore.node, WorkflowStore.node],
})
