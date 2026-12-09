import { IssueStore } from "@vibest/core/issue/store"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { type Sender } from "@vibest/schema/event"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { userSender } from "../gates.ts"
import * as Listing from "../listing.ts"
import { Remote } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"
import { Routing } from "./remote.ts"

export const actorOf = Effect.map(Caller, (caller): Sender =>
  Predicate.isTagged(caller, "Session")
    ? { type: "agent", session: caller.sessionId }
    : Predicate.isTagged(caller, "Remote") && caller.session !== undefined
      ? { type: "agent", session: caller.session }
      : userSender(caller),
)

export const IssueHandler = HttpApiBuilder.group(VibestApi, "server.issue", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, readProject } = yield* CallerChecks.Service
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

          return yield* issues.update(project.id, params.issueId, payload, yield* actorOf)
        }),
      )
      .handle("issue.list", ({ query }) =>
        Effect.gen(function* () {
          const project = yield* readProject("issue.list")
          const page = yield* pageRequest(query)

          const rows = yield* issues.list(project?.id, query.status, page)

          return pageReply(pageOf(rows, page.limit, (issue) => [issue.projectId, issue.number]))
        }),
      )
      .handle("issue.get", ({ params }) =>
        Effect.gen(function* () {
          const project = yield* readProject("issue.get")

          const issue =
            project === undefined
              ? yield* issues.anywhere(params.issueId)
              : yield* issues.get(project.id, params.issueId)

          const away = yield* remote.list(yield* listScope(undefined), true)
          const named = new Set(issue.sessions)

          return {
            ...issue,
            sessions: [
              ...(yield* listing.onIssue(issue.projectId, issue.sessions)),
              ...away.sessions.filter((session) => named.has(session.sessionId)),
            ],
          }
        }),
      )
  }),
)
