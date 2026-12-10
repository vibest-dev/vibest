import { Harness } from "@vibest/schema/harness"
import { MachineIncompatible, MachineUnavailable, MachineNotFound } from "@vibest/schema/machine"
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
import { Forbidden, InvalidRequest } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.harness").add(
  HttpApiEndpoint.get("harness.list", "/api/harness", {
    success: Page("HarnessPage", HarnessInfo),
    error: [Forbidden, MachineNotFound, MachineUnavailable, MachineIncompatible],
  }).pipe(
    described("List harnesses: whether each can start and the state of its model list", "open", {
      codemode: "default",
    }),
  ),
  HttpApiEndpoint.get("harness.get", "/api/harness/:harness", {
    params: Schema.Struct({ harness: Schema.String }),
    success: HarnessInfo,
    error: [Forbidden, HarnessNotFound, MachineNotFound, MachineUnavailable, MachineIncompatible],
  }).pipe(described("Get one harness", "open", { codemode: "default" })),
  HttpApiEndpoint.get("harness.models", "/api/harness/:harness/model", {
    params: Schema.Struct({ harness: Schema.String }),
    query: Schema.Struct({
      provider: Schema.optional(Schema.String),
    }),
    success: Page("HarnessModelPage", HarnessModel),
    error: [
      Forbidden,
      InvalidRequest,
      HarnessNotFound,
      HarnessUnavailable,
      HarnessListingFailed,
      MachineNotFound,
      MachineUnavailable,
      MachineIncompatible,
    ],
  }).pipe(
    described(
      "List a harness's models from the kept list; waits only for the harness's first listing, at most 15 seconds",
      "open",
      { codemode: "default" },
    ),
  ),
  HttpApiEndpoint.get("harness.setup", "/api/harness/:harness/setup", {
    params: Schema.Struct({ harness: Schema.String }),
    success: Page("HarnessSetupPage", HarnessSetup),
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(UserMiddleware)
    .middleware(CallerMiddleware)
    .pipe(described("List the setup changes a harness still needs", "user")),
  HttpApiEndpoint.post("harness.install", "/api/harness/:harness/setup", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Harness.InstallInput,
    success: Schema.Void,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(UserMiddleware)
    .middleware(CallerMiddleware)
    .pipe(described("Apply a reviewed harness setup", "user")),
)

export type HarnessEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const HarnessGroup = endpoints.middleware(ProtocolMiddleware).annotateMerge(
  OpenApi.annotations({
    title: "harness",
    description: "Coding agent harnesses (claude, pi, agy, grok): which can start, their models, their setup",
  }),
)
