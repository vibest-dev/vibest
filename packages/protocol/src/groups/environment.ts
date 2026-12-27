import {
  Environment,
  EnvironmentAlreadyAdded,
  EnvironmentFailed,
  EnvironmentIncompatible,
  EnvironmentInviteFailed,
  EnvironmentLoad,
  EnvironmentUnavailable,
  EnvironmentNotFound,
  EnvironmentUpgradeFailed,
  GuestNotFound,
} from "@vibest/schema/environment"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

export const GUEST_PATH = "/api/environment/guest"

const endpoints = HttpApiGroup.make("server.environment").add(
  HttpApiEndpoint.get("environment.list", "/api/environment", {
    success: Page("EnvironmentPage", Environment.Info, {
      environmentId: Environment.Id,
      guests: Schema.Array(Environment.Guest),
      phones: Schema.optionalKey(Schema.Array(Environment.Phone)),
      name: Schema.optionalKey(Schema.String).annotateKey({ description: "This environment's own name" }),
    }),
    error: [Forbidden],
  }).pipe(
    described("List environments", "open", {
      codemode: "offered",
      description:
        "environmentId identifies the serving environment. The data array lists the environments it reaches; guests, the environments that may connect to it by code; phones, the phones that may.",
    }),
  ),
  HttpApiEndpoint.post("environment.add", "/api/environment", {
    payload: Environment.AddInput,
    success: Environment.Added,
    error: [Forbidden, EnvironmentFailed, EnvironmentUnavailable, EnvironmentIncompatible, EnvironmentAlreadyAdded],
  }).pipe(described("Add environment", "agent", { here: "link" })),
  HttpApiEndpoint.post("environment.invite", "/api/environment/invite", {
    success: Environment.Invited,
    error: [Forbidden, EnvironmentInviteFailed],
  }).pipe(
    described("Make a one-time code that lets a phone or another environment connect to this one", "user", {
      here: "link",
    }),
  ),
  HttpApiEndpoint.delete("environment.revoke", `${GUEST_PATH}/:environmentId`, {
    params: Schema.Struct({ environmentId: Environment.Id }),
    success: Environment.Revoked,
    error: [Forbidden, GuestNotFound],
  }).pipe(
    described("Stop an environment or a phone that came in by code from connecting to this one", "user", {
      here: "link",
      description:
        "Takes the id of an environment under guests or of a phone under phones. The answer has it in environmentId.",
    }),
  ),
  HttpApiEndpoint.get("experimental.environment.load", "/api/experimental/environment/load", {
    success: EnvironmentLoad,
    error: [Forbidden, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(described("Read environment load", "open", { codemode: "offered" })),
  HttpApiEndpoint.post("environment.connect", "/api/environment/:environmentId/connect", {
    params: Schema.Struct({ environmentId: Environment.Id }),
    success: Environment.Info,
    error: [Forbidden, EnvironmentNotFound],
  }).pipe(described("Connect to an environment now", "agent", { here: "link" })),
  HttpApiEndpoint.post("environment.upgrade", "/api/environment/:environmentId/upgrade", {
    params: Schema.Struct({ environmentId: Environment.Id }),
    payload: Environment.UpgradeInput,
    success: Environment.Info,
    error: [Forbidden, EnvironmentNotFound, EnvironmentUpgradeFailed],
  }).pipe(
    described("Upgrade an environment added by invite code to this vibest's version and reconnect", "user", {
      here: "link",
      description:
        "Answers once that environment is back on this version, which can take minutes. An environment added over SSH is refused: vibest environment upgrade upgrades it over SSH.",
    }),
  ),
  HttpApiEndpoint.delete("environment.remove", "/api/environment/:environmentId", {
    params: Schema.Struct({ environmentId: Environment.Id }),
    success: Environment.Removed,
    error: [Forbidden, EnvironmentNotFound],
  }).pipe(described("Remove environment", "agent", { here: "link" })),
)

export type EnvironmentEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const EnvironmentGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "environment",
      description:
        "Other environments this vibestd reaches over ssh or by invite code: list, add, invite, revoke, load, connect, upgrade, remove",
    }),
  )
