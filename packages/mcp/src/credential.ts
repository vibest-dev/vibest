import crypto from "node:crypto"

import type { Credential } from "@vibest/core/provider/credential"
import { type Credential as Schemas, Integration } from "@vibest/schema/provider"
import { Effect, Option, Schema } from "effect"

export * as McpCredential from "./credential.ts"

export const ClientInfo = Schema.Struct({
  clientId: Schema.String,
  clientSecret: Schema.optional(Schema.String),
})

export const Discovery = Schema.Struct({ authorizationServer: Schema.String, resource: Schema.String })

export type Discovery = typeof Discovery.Type

const Metadata = Schema.Struct({
  clientInfo: Schema.optional(ClientInfo),
  discovery: Schema.optional(Discovery),
  issuer: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
})

const decodeMetadata = Schema.decodeUnknownOption(Metadata)

export const metadataOf = (value: Schemas.OAuth): typeof Metadata.Type =>
  Option.getOrElse(decodeMetadata(value.metadata ?? {}), () => ({}))

export const canonicalServerUrl = (rawUrl: string): string => {
  const parsed = new URL(rawUrl)
  parsed.hash = ""

  return parsed.toString()
}

export const integrationID = (server: string, url: string) =>
  Integration.ID.make(
    `mcp_${crypto
      .createHash("sha1")
      .update(`${server}\0${canonicalServerUrl(url)}`)
      .digest("hex")
      .slice(0, 16)}`,
  )

export const methodID = (server: string, url: string) => Integration.MethodID.make(integrationID(server, url))

export interface Active {
  readonly id: Schemas.ID
  readonly value: Schemas.OAuth
}

export const active = (credentials: Credential.Interface, server: string, url: string) =>
  credentials.list.pipe(
    Effect.map((entries): Active | undefined => {
      const id = integrationID(server, url)
      const found = entries.find((entry) => entry.integrationID === id && entry.active)

      return found?.value.type === "oauth" ? { id: found.id, value: found.value } : undefined
    }),
    Effect.orElseSucceed(() => undefined),
  )
