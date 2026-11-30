import { TaskStore } from "@vibest/core/task/store"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { type Sender } from "@vibest/schema/event"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const actorOf = Effect.map(Caller, (caller): Sender =>
  Predicate.isTagged(caller, "Session") ? { type: "agent", session: caller.sessionId } : { type: "user" },
)

export const TaskHandler = HttpApiBuilder.group(VibestApi, "server.task", (handlers) =>
  Effect.gen(function* () {
    const { scope } = yield* CallerChecks.Service
    const tasks = yield* TaskStore.Service

    return handlers
      .handle("task.create", ({ payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("task.create")

          return yield* tasks.create(project.id, payload, yield* actorOf)
        }),
      )
      .handle("task.update", ({ params, payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("task.update")

          return yield* tasks.update(project.id, params.ref, payload, yield* actorOf)
        }),
      )
      .handle("task.list", ({ query }) =>
        scope("task.list").pipe(Effect.flatMap((project) => tasks.list(project.id, query.status))),
      )
      .handle("task.get", ({ params }) =>
        scope("task.get").pipe(Effect.flatMap((project) => tasks.get(project.id, params.ref))),
      )
  }),
)
