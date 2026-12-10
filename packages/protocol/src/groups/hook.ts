import { Accepted, HarnessUnavailable, SessionNotFound } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, AgentMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.hook").add(
  HttpApiEndpoint.post("hook.ready", "/api/hook/:harness/ready", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Schema.Struct({
      pid: Schema.optional(Schema.Int),
      harnessSessionId: Schema.optional(Schema.String),
    }),
    success: Schema.Struct({ processId: Schema.optional(Schema.Number), executionId: Schema.optional(Schema.Number) }),
    error: [Forbidden, SessionNotFound],
  })
    .middleware(AgentMiddleware)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(described("Report harness session ready", "session")),
  HttpApiEndpoint.post("hook.prompt", "/api/hook/:harness/prompt", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Schema.String.pipe(HttpApiSchema.asText()),
    success: [Accepted, HttpApiSchema.NoContent],
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AdmissionMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(described("Report harness prompt hook", "session")),
  HttpApiEndpoint.post("hook.executionEnd", "/api/hook/:harness/execution-end", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Schema.String.pipe(HttpApiSchema.asText()),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Report harness execution-end hook", "session")),
  HttpApiEndpoint.post("hook.guard", "/api/hook/:harness/guard", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Schema.String.pipe(HttpApiSchema.asText()),
    success: Schema.Unknown,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AgentMiddleware)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(described("Check harness tool call guard", "session")),
)

export type HookEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const HookGroup = endpoints.annotateMerge(
  OpenApi.annotations({
    title: "hook",
    description: "What harness hooks report to vibestd: ready, prompt, execution end, tool call guard",
  }),
)
