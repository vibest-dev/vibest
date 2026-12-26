import { HarnessState } from "@vibest/schema/harness-state"
import { Hook } from "@vibest/schema/hook"
import { Accepted, HarnessUnavailable, SessionNotFound } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"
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
      described("Report what changed in the state of the running harness", "session", {
        here: "process",
        raw: false,
      }),
    ),
  HttpApiEndpoint.post("hook.live", "/api/hook/:harness/live", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Transcript.Live,
    success: Hook.LiveAnswer,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(AgentMiddleware)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(
      described(
        "Report the text the agent writes now; the answer says whether a client shows it. Without parts it comes when a client does",
        "session",
        { here: "process", raw: false },
      ),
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
      "What harness hooks report to vibestd: ready, prompt, execution end, tool call guard, model and context, the text being written, requests to the person",
  }),
)
