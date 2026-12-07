import { MachineName } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import {
  HarnessInfo,
  HarnessListingFailed,
  HarnessModel,
  HarnessNotFound,
  HarnessSetup,
  HarnessUnavailable,
} from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden, InvalidRequestError } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.harness").add(
  HttpApiEndpoint.get("harness.list", "/api/harness", {
    query: Schema.Struct({
      machine: Schema.optional(MachineName),
    }),
    success: Schema.Struct({ data: Schema.Array(HarnessInfo) }),
    error: [Forbidden, UnknownMachine, MachineUnavailable, MachineIncompatible],
  }).pipe(
    described("List harnesses: whether each can start and the state of its model list", ["open", "remote"], {
      codemode: "default",
    }),
  ),
  HttpApiEndpoint.get("harness.get", "/api/harness/:harnessID", {
    params: Schema.Struct({ harnessID: Schema.String }),
    query: Schema.Struct({
      machine: Schema.optional(MachineName),
    }),
    success: Schema.Struct({ data: HarnessInfo }),
    error: [Forbidden, HarnessNotFound, UnknownMachine, MachineUnavailable, MachineIncompatible],
  }).pipe(described("Get one harness", ["open", "remote"], { codemode: "default" })),
  HttpApiEndpoint.get("harness.models", "/api/harness/:harnessID/model", {
    params: Schema.Struct({ harnessID: Schema.String }),
    query: Schema.Struct({
      provider: Schema.optional(Schema.String),
      machine: Schema.optional(MachineName),
    }),
    success: Schema.Struct({ data: Schema.Array(HarnessModel) }),
    error: [
      Forbidden,
      InvalidRequestError,
      HarnessNotFound,
      HarnessUnavailable,
      HarnessListingFailed,
      UnknownMachine,
      MachineUnavailable,
      MachineIncompatible,
    ],
  }).pipe(
    described(
      "List a harness's models from the kept list; waits only for the harness's first listing, at most 15 seconds",
      ["open", "remote"],
      { codemode: "default" },
    ),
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
