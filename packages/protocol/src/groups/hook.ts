import { HarnessState } from "@vibest/schema/harness-state"
import { Hook } from "@vibest/schema/hook"
import { Accepted, HarnessUnavailable, SessionNotFound } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, AgentMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.hook").add(
  HttpApiEndpoint.post("hook.ready", "/api/hook/:harness/ready", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Hook.ReadyInput,
    success: Hook.Ready,
    error: [Forbidden, SessionNotFound],
  })
    .middleware(AgentMiddleware)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(described("Report harness session ready", "session", { here: "process", raw: false })),
  HttpApiEndpoint.post("hook.prompt", "/api/hook/:harness/prompt", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Hook.Report.pipe(HttpApiSchema.asText()),
    success: [Accepted, HttpApiSchema.NoContent],
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AdmissionMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(described("Report harness prompt hook", "session", { here: "process", raw: false })),
  HttpApiEndpoint.post("hook.executionEnd", "/api/hook/:harness/execution-end", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Hook.Report.pipe(HttpApiSchema.asText()),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Report harness execution-end hook", "session", { here: "process", raw: false })),
  HttpApiEndpoint.post("hook.guard", "/api/hook/:harness/guard", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Hook.Report.pipe(HttpApiSchema.asText()),
    success: Hook.GuardAnswer,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AgentMiddleware)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(described("Check harness tool call guard", "session", { here: "process", raw: false })),
  HttpApiEndpoint.post("hook.state", "/api/hook/:harness/state", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: HarnessState.Report,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AgentMiddleware)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(
      described("Report what changed of the harness's model, context and commands", "session", {
        here: "process",
        raw: false,
      }),
    ),
  HttpApiEndpoint.post("hook.request", "/api/hook/:harness/request", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Hook.Report.pipe(HttpApiSchema.asText()),
    success: [Hook.RequestAnswer, HttpApiSchema.NoContent],
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AgentMiddleware)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(
      described(
        "Report what the harness asks the person and wait for the answer; no content when its terminal answered",
        "session",
        { here: "process", raw: false },
      ),
    ),
)

export type HookEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const HookGroup = endpoints.annotateMerge(
  OpenApi.annotations({
    title: "hook",
    description:
      "What harness hooks report to vibestd: ready, prompt, execution end, tool call guard, model, context and commands, requests to the person",
  }),
)
