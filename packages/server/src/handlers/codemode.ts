import { type AgentMcpScope, mcpDisallowedMessage } from "@vibest/core/agent/mcp-scope"
import { CodeMode } from "@vibest/core/codemode"
import { readCodeFile } from "@vibest/core/codemode/code-file"
import { ToolOutput } from "@vibest/core/tool-output"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller, type CallerIdentity } from "@vibest/protocol/middleware"
import { InvalidRequest } from "@vibest/schema/error"
import { encodeHeaderValue } from "@vibest/schema/header"
import { DIRECTORY_HEADER, PROJECT_HEADER, PROTOCOL_HEADER, SESSION_HEADER } from "@vibest/schema/headers"
import { Effect, Option, Predicate } from "effect"
import { Headers, HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { VIBEST_NAMESPACE } from "../codemode/vibest-api-tools.ts"
import { agentOutput } from "./agent-output.ts"
import * as CallerChecks from "./caller.ts"

const FORWARDED_CALLER_HEADERS = [PROTOCOL_HEADER, SESSION_HEADER, PROJECT_HEADER] as const

const extractCallerHeaders = (headers: Headers.Headers, caller: CallerIdentity): Record<string, string> | undefined => {
  const out: Record<string, string> = {}

  for (const name of FORWARDED_CALLER_HEADERS) {
    const value = Option.getOrUndefined(Headers.get(headers, name))

    if (value !== undefined) out[name] = value
  }

  if (Predicate.isTagged(caller, "Cli") && caller.directory !== undefined)
    out[DIRECTORY_HEADER] = encodeHeaderValue(caller.directory)

  return PROTOCOL_HEADER in out ? out : undefined
}

const assertAllowedServers = (
  scope: Option.Option<AgentMcpScope>,
  method: string,
  servers: ReadonlyArray<string> | undefined,
): Effect.Effect<void, Forbidden> => {
  if (Option.isNone(scope) || servers === undefined) return Effect.void

  for (const server of servers) {
    if (server !== VIBEST_NAMESPACE && !scope.value.allowed.has(server)) {
      return Effect.fail(new Forbidden({ method, message: mcpDisallowedMessage(scope.value, server) }))
    }
  }

  return Effect.void
}

export const CodeModeHandler = HttpApiBuilder.group(VibestApi, "server.codemode", (handlers) =>
  Effect.gen(function* () {
    const codemode = yield* CodeMode.Service
    const toolOutput = yield* ToolOutput.Service
    const checks = yield* CallerChecks.Service

    return handlers
      .handle("experimental.codemode.execute", ({ payload }) =>
        Effect.gen(function* () {
          const scope = yield* checks.mcpScope
          yield* assertAllowedServers(scope, "experimental.codemode.execute", payload.servers)

          const request = yield* HttpServerRequest.HttpServerRequest
          const caller = yield* Caller
          const headers = extractCallerHeaders(request.headers, caller)
          const allowedExternalServers = Option.isSome(scope) ? [...scope.value.allowed] : undefined

          const { codeFile, code: inline, ...rest } = payload

          if ((codeFile === undefined) === (inline === undefined))
            return yield* new InvalidRequest({ message: "Give the code or codeFile, not both and not neither" })

          const project = codeFile === undefined ? undefined : yield* checks.project("experimental.codemode.execute")

          const code =
            codeFile === undefined || project === undefined
              ? inline
              : yield* readCodeFile(project.id, CallerChecks.callingSession(caller)?.sessionId, codeFile)

          const result = yield* codemode.execute(
            { ...rest, code: code ?? "" },
            {
              ...(headers !== undefined && { headers }),
              ...(allowedExternalServers !== undefined && { allowedExternalServers }),
            },
          )

          return yield* toolOutput.truncateExecutionResult(result, {
            ...(yield* agentOutput),
            ...(project !== undefined && { projectId: project.id }),
          })
        }),
      )
      .handle("experimental.codemode.declarations", ({ query }) =>
        Effect.gen(function* () {
          const scope = yield* checks.mcpScope
          const servers = query.server !== undefined ? [query.server] : undefined
          yield* assertAllowedServers(scope, "experimental.codemode.declarations", servers)

          const allowedExternalServers = Option.isSome(scope) ? [...scope.value.allowed] : undefined

          return yield* codemode.declarations({
            ...(servers !== undefined && { servers }),
            ...(allowedExternalServers !== undefined && { allowedExternalServers }),
          })
        }),
      )
  }),
)
