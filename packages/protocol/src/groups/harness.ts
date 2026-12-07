import { MachineName } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import { HarnessAvailability, HarnessModels, HarnessSetup, HarnessUnavailable } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.harness").add(
  HttpApiEndpoint.get("harness.list", "/api/harness", {
    query: Schema.Struct({
      machine: Schema.optional(MachineName),
    }),
    success: Schema.Array(HarnessAvailability),
    error: [Forbidden, UnknownMachine, MachineUnavailable, MachineIncompatible],
  }).pipe(described("List harnesses and whether each can start", ["open", "remote"], { codemode: "default" })),
  HttpApiEndpoint.get("harness.models", "/api/harness/:harness/models", {
    params: Schema.Struct({ harness: Schema.String }),
    query: Schema.Struct({
      provider: Schema.optional(Schema.String),
      machine: Schema.optional(MachineName),
    }),
    success: HarnessModels,
    error: [Forbidden, HarnessUnavailable, UnknownMachine, MachineUnavailable, MachineIncompatible],
  }).pipe(
    described("List one harness's models, with when they were listed", ["open", "remote"], { codemode: "default" }),
  ),
  HttpApiEndpoint.get("harness.setup", "/api/harness/setup", {
    query: Schema.Struct({ harness: Schema.optional(Schema.String) }),
    success: Schema.Array(HarnessSetup),
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(UserMiddleware)
    .middleware(CallerMiddleware)
    .pipe(described("List the setup changes harnesses still need", "user")),
  HttpApiEndpoint.post("harness.install", "/api/harness/setup", {
    payload: Schema.Struct({ harness: Schema.String, reviewed: Schema.NullOr(Schema.String) }),
    success: Schema.Void,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(UserMiddleware)
    .middleware(CallerMiddleware)
    .pipe(described("Apply a reviewed harness setup", "user")),
)

export type HarnessEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const HarnessGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "harness" }))
