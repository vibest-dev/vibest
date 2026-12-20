import { EnvironmentIncompatible, EnvironmentUnavailable, EnvironmentNotFound } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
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
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.harness").add(
  HttpApiEndpoint.get("harness.list", "/api/harness", {
    success: Page("HarnessPage", HarnessInfo),
    error: [Forbidden, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(
    described("List harnesses: whether each can start and the state of its model list", "open", {
      codemode: "default",
    }),
  ),
  HttpApiEndpoint.get("harness.get", "/api/harness/:harness", {
    params: Schema.Struct({ harness: Schema.String }),
    success: HarnessInfo,
    error: [Forbidden, HarnessNotFound, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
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
      EnvironmentNotFound,
      EnvironmentUnavailable,
      EnvironmentIncompatible,
    ],
  }).pipe(
    described(
      "List a harness's models from the kept list; waits only for the harness's first listing, at most 15 seconds",
      "open",
      { codemode: "default" },
    ),
  ),
  HttpApiEndpoint.get("experimental.harness.setup", "/api/experimental/harness/:harness/setup", {
    params: Schema.Struct({ harness: Schema.String }),
    success: Page("HarnessSetupPage", HarnessSetup),
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(CallerMiddleware)
    .pipe(described("List the setup changes a harness still needs", "agent")),
  HttpApiEndpoint.post("experimental.harness.install", "/api/experimental/harness/:harness/setup", {
    params: Schema.Struct({ harness: Schema.String }),
    payload: Harness.InstallInput,
    success: Schema.Void,
    error: [Forbidden, HarnessUnavailable],
  })
    .middleware(CallerMiddleware)
    .pipe(described("Apply a reviewed harness setup", "agent")),
)

export type HarnessEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const HarnessGroup = endpoints.middleware(ProtocolMiddleware).annotateMerge(
  OpenApi.annotations({
    title: "harness",
    description: "Harnesses, the coding CLIs (claude, pi, agy, grok): which can start, their models, their setup",
  }),
)
