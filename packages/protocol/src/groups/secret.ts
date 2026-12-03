import { ServiceUnavailableError } from "@vibest/schema/provider"
import { Info, Name, SecretNotFoundError } from "@vibest/schema/secret"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const nameParam = { name: Schema.String }

export const SecretGroup = HttpApiGroup.make("server.secret")
  .add(
    HttpApiEndpoint.get("secret.list", "/api/secret", {
      success: Schema.Struct({ data: Schema.Array(Info) }),
      error: [Forbidden, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "secret.list",
        summary: "List secrets",
        description:
          "List stored secret names, descriptions and update times, and auth/<integration> for active keys, without values.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("secret.set", "/api/secret/:name", {
      params: { name: Name },
      payload: Schema.Struct({ value: Schema.String, description: Schema.optional(Schema.String) }),
      success: HttpApiSchema.NoContent,
      error: [Forbidden, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "secret.set",
        summary: "Set secret",
        description: "Store or replace a secret value.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("secret.remove", "/api/secret/:name", {
      params: nameParam,
      success: HttpApiSchema.NoContent,
      error: [Forbidden, SecretNotFoundError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "secret.remove",
        summary: "Remove secret",
        description: "Remove a stored secret.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("secret.reveal", "/api/secret/:name/value", {
      params: nameParam,
      success: Schema.Struct({ value: Schema.String }),
      error: [Forbidden, SecretNotFoundError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "secret.reveal",
        summary: "Reveal secret",
        description: "Return a stored secret value or the active key of auth/<integration>; the user only.",
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "secret" }))
