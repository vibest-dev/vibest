import { Schema } from "effect"

import { UUID_V4 } from "./id-form.ts"
import { Id as ProjectIdSchema } from "./project-id.ts"
import { Id as SessionIdSchema, Prefix } from "./session-id.ts"

export const ID = UUID_V4

export const RequestId = Schema.NonEmptyString.check(Schema.isMaxLength(256)).annotate({
  identifier: "RequestId",
  description: "An idempotency key chosen by the caller: a second request with the same key is not queued again.",
})

export { generatedId } from "./id-form.ts"

export const ProjectId = ProjectIdSchema

export type ProjectId = typeof ProjectId.Type

export const SessionId = SessionIdSchema

export type SessionId = typeof SessionId.Type

export const SessionPrefix = Prefix

export const ProjectPrefix = /^prj_[0-9A-Za-z]{8,26}$/

export const sessionLabel = (session: { readonly id: string; readonly title: string }) =>
  session.title === "" ? session.id : `${session.id} (${session.title})`

export const entryLabel = (directory: string) => {
  const name = directory
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1)

  return name ? `Vibest/${name}` : "Vibest"
}

declare const crypto: { readonly randomUUID: () => string }

export const randomId = (): string => crypto.randomUUID()
