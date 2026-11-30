import { Schema } from "effect"

export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export const RequestId = Schema.String.check(Schema.isUUID(4))

export const ProjectId = Schema.NonEmptyString

export type ProjectId = typeof ProjectId.Type

export const SessionId = Schema.String.check(Schema.isStartingWith("ses_"))

export type SessionId = typeof SessionId.Type

export const MachineName = Schema.NonEmptyString

export type MachineName = typeof MachineName.Type

export const SessionPrefix = /^ses_[0-9A-Za-z]{1,26}$/

export const ProjectIdPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/

export const sessionLabel = (session: { readonly id: string; readonly name: string }) =>
  session.name === "" ? session.id : `${session.id} (${session.name})`

export const entryLabel = (directory: string) => {
  const name = directory
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1)

  return name ? `Vibest/${name}` : "Vibest"
}

declare const crypto: { readonly randomUUID: () => string }

export const randomId = (): string => crypto.randomUUID()
