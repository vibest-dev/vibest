import { InvalidRequestError } from "@vibest/schema/error"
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
  .add(
    HttpApiEndpoint.post("secret.read", "/api/secret/read", {
      payload: Schema.Struct({ path: Schema.String }),
      success: Schema.Struct({ content: Schema.String }),
      error: [Forbidden, InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "secret.read",
        summary: "Read a file with placeholders",
        description:
          "Read a file with stored values replaced by <vibest-secret:NAME> and unvaulted secret-like values by <vibest-secret:UNVAULTED:sha256:HASH>.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("secret.write", "/api/secret/write", {
      payload: Schema.Struct({ path: Schema.String, content: Schema.String }),
      success: Schema.Struct({ restored: Schema.Number }),
      error: [Forbidden, InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "secret.write",
        summary: "Write a file restoring placeholders",
        description:
          "Write a file with <vibest-secret:NAME> placeholders replaced by stored values and UNVAULTED placeholders by the values the file holds.",
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "secret" }))
