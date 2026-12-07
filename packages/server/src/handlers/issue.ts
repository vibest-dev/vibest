import { IssueStore } from "@vibest/core/issue/store"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { type Sender } from "@vibest/schema/event"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as Listing from "../listing.ts"
import { Remote } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"
import { Routing } from "./remote.ts"

export const actorOf = Effect.map(Caller, (caller): Sender =>
  Predicate.isTagged(caller, "Session") ? { type: "agent", session: caller.sessionId } : { type: "user" },
)

export const IssueHandler = HttpApiBuilder.group(VibestApi, "server.issue", (handlers) =>
  Effect.gen(function* () {
    const { scope, known } = yield* CallerChecks.Service
    const issues = yield* IssueStore.Service
    const listing = yield* Listing.Service
    const remote = yield* Remote.Service
    const { listScope } = yield* Routing

    return handlers
      .handle("issue.create", ({ payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("issue.create")

          return yield* issues.create(project.id, payload, yield* actorOf)
        }),
      )
      .handle("issue.update", ({ params, payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("issue.update")

          return yield* issues.update(project.id, params.ref, payload, yield* actorOf)
        }),
      )
      .handle("issue.list", ({ query }) =>
        known("issue.list", query.directory).pipe(Effect.flatMap((project) => issues.list(project.id, query.status))),
      )
      .handle("issue.get", ({ params, query }) =>
        Effect.gen(function* () {
          const project = yield* known("issue.get", query.directory)
          const issue = yield* issues.get(project.id, params.ref)
          const away = yield* remote.list(yield* listScope(undefined), true)

          return {
            ...issue,
            sessions: yield* listing.onIssue(project.id, issue.sessions, Listing.shownBy(away.sessions)),
          }
        }),
      )
  }),
)
