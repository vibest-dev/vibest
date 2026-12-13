import { IssueStore } from "@vibest/core/issue/store"
import { Remote } from "@vibest/core/machine/remote"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as Listing from "../listing.ts"
import * as CallerChecks from "./caller.ts"
import { issueScope, Routing } from "./remote.ts"

export const IssueHandler = HttpApiBuilder.group(VibestApi, "server.issue", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, readProject, actor } = yield* CallerChecks.Service
    const issues = yield* IssueStore.Service
    const listing = yield* Listing.Service
    const remote = yield* Remote.Service
    const { listScope } = yield* Routing

    return handlers
      .handle("issue.create", ({ payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("issue.create")

          return yield* issues.create(project.id, payload, yield* actor)
        }),
      )
      .handle("issue.update", ({ params, payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("issue.update")

          return yield* issues.update(project.id, params.issueId, payload, yield* actor)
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

          const named = new Set(issue.sessions)

          const away = yield* remote.list(
            issueScope(yield* listScope(undefined), issue.projectId),
            true,
            undefined,
            issue.sessions,
          )

          const rows = [
            ...(yield* listing.onIssue(
              issue.projectId,
              issue.sessions,
              undefined,
              Predicate.isTagged(yield* Caller, "Remote"),
            )),
            ...away.sessions.filter((session) => named.has(session.sessionId)),
          ]

          return { issue, sessions: Listing.mergedPage(rows, [], Math.max(rows.length, 1)).data }
        }),
      )
  }),
)
