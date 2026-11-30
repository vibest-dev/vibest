import { MachineName } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import { HarnessChoice, HarnessSetupPlan, HarnessUnavailable } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

export const HarnessGroup = HttpApiGroup.make("server.harness")
  .add(
    HttpApiEndpoint.get("harness.list", "/api/harness", {
      query: Schema.Struct({
        provider: Schema.optional(Schema.String),
        machine: Schema.optional(MachineName),
      }),
      success: Schema.Array(HarnessChoice),
      error: [Forbidden, UnknownMachine, MachineUnavailable, MachineIncompatible],
    }).annotateMerge(OpenApi.annotations({ identifier: "harness.list", summary: "List harnesses" })),
  )
  .add(
    HttpApiEndpoint.get("harness.setupPlan", "/api/harness/setup", {
      query: Schema.Struct({ harness: Schema.optional(Schema.String) }),
      success: Schema.Array(HarnessSetupPlan),
      error: [Forbidden, HarnessUnavailable],
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "harness.setupPlan",
          summary: "List the setup changes harnesses still need",
        }),
      )
      .middleware(CallerMiddleware),
  )
  .add(
    HttpApiEndpoint.post("harness.setup", "/api/harness/setup", {
      payload: Schema.Struct({ harness: Schema.String, reviewed: Schema.NullOr(Schema.String) }),
      success: Schema.Void,
      error: [Forbidden, HarnessUnavailable],
    })
      .annotateMerge(OpenApi.annotations({ identifier: "harness.setup", summary: "Apply a reviewed harness setup" }))
      .middleware(CallerMiddleware),
  )
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "harness" }))
