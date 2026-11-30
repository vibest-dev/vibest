import { MachineName } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import { HarnessChoice, HarnessSetup, HarnessUnavailable } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserOnlyMiddleware } from "../middleware.ts"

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
    HttpApiEndpoint.get("harness.setup", "/api/harness/setup", {
      query: Schema.Struct({ harness: Schema.optional(Schema.String) }),
      success: Schema.Array(HarnessSetup),
      error: [Forbidden, HarnessUnavailable],
    })
      .middleware(UserOnlyMiddleware)
      .middleware(CallerMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "harness.setup",
          summary: "List the setup changes harnesses still need",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("harness.install", "/api/harness/setup", {
      payload: Schema.Struct({ harness: Schema.String, reviewed: Schema.NullOr(Schema.String) }),
      success: Schema.Void,
      error: [Forbidden, HarnessUnavailable],
    })
      .middleware(UserOnlyMiddleware)
      .middleware(CallerMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "harness.install", summary: "Apply a reviewed harness setup" })),
  )
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "harness" }))
