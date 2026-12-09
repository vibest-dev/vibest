import { type HookCaller, Integration } from "@vibest/core/harness/integration"
import { Harnesses, unprovided } from "@vibest/core/harness/registry"
import { guardInputOf } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { AgentCaller } from "@vibest/protocol/middleware"
import { SESSION_HEADER } from "@vibest/protocol/protocol"
import { SessionNotFound } from "@vibest/schema/session"
import { Effect } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { integrationOf, noteOpen, processOf, reader } from "../gates.ts"

export const HookHandler = HttpApiBuilder.group(VibestApi, "server.hook", (handlers) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const harnesses = yield* Harnesses.Service
    const integration = yield* Integration.Service

    const checkedHarness = (method: string, harness: string) =>
      Effect.gen(function* () {
        const caller = yield* AgentCaller
        const adapter = harnesses.find(harness)

        if (adapter === undefined) return yield* unprovided(harness, harnesses.all)
        const row = yield* sessionStore.sessionIdentity(caller.sessionId)

        if (!row) return yield* new Forbidden({ method, message: `no session ${caller.sessionId}` })

        if (row.harness !== harness)
          return yield* new Forbidden({
            method,
            message: `session ${row.id} runs ${row.harness}, not ${harness}`,
          })

        return { row, adapter }
      })

    const reported = <E>(
      harness: string,
      request: HttpServerRequest.HttpServerRequest,
      report: (who: HookCaller, body: string) => Effect.Effect<unknown, E>,
    ) =>
      Effect.gen(function* () {
        const read = reader(request.headers)
        const id = read(SESSION_HEADER)

        if (id === undefined) return HttpServerResponse.empty({ status: 204 })
        yield* noteOpen(sessionStore, read, id)
        const body = yield* request.text.pipe(Effect.orElseSucceed(() => ""))
        const answer = yield* report({ id, harness, process: processOf(read) }, body)

        return answer === undefined ? HttpServerResponse.empty({ status: 204 }) : HttpServerResponse.jsonUnsafe(answer)
      })

    return handlers
      .handle("hook.ready", ({ payload: { pid, harness, harnessSessionId } }) =>
        Effect.gen(function* () {
          const caller = yield* AgentCaller
          const request = yield* HttpServerRequest.HttpServerRequest
          const read = reader(request.headers)
          const row = yield* sessionStore.sessionIdentity(caller.sessionId)

          if (!row)
            return yield* new SessionNotFound({
              sessionId: caller.sessionId,
              message: `no session ${caller.sessionId}`,
            })

          if (harnessSessionId !== undefined) {
            if (row.parentId === null && harness === row.harness)
              yield* integration.conversation(caller.sessionId, harnessSessionId, processOf(read))

            return {}
          }

          const current = yield* integration.ready(caller.sessionId, pid, integrationOf(read), processOf(read))

          return current === undefined ? {} : { process: current }
        }),
      )
      .handleRaw("hook.prompt", ({ params: { harness }, request }) => reported(harness, request, integration.prompt))
      .handleRaw("hook.executionEnd", ({ params: { harness }, request }) =>
        reported(harness, request, integration.executionEnd),
      )
      .handleRaw("hook.guard", ({ params: { harness }, request }) =>
        Effect.gen(function* () {
          const { row, adapter } = yield* checkedHarness("hook.guard", harness)
          const body = yield* request.text.pipe(Effect.orElseSucceed(() => ""))

          const formatGuard = (reason: string | undefined) =>
            adapter.guardAnswer === undefined
              ? reason === undefined
                ? {}
                : { deny: reason }
              : adapter.guardAnswer(reason)

          const call = guardInputOf(adapter, body)

          if (call === undefined) return HttpServerResponse.jsonUnsafe(formatGuard(undefined))

          const answer = yield* integration.guard(row.id, call).pipe(
            Effect.map(formatGuard),
            Effect.catch((e) =>
              Effect.succeed(formatGuard(`vibest could not check this tool call (${String(e)}); it is refused.`)),
            ),
          )

          return HttpServerResponse.jsonUnsafe(answer)
        }),
      )
  }),
)
