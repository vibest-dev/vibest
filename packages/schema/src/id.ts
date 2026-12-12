import { Schema } from "effect"

import { generatedBody, generatedId, MachineNamePattern, qualified } from "./id-form.ts"

export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export const RequestId = Schema.NonEmptyString.check(Schema.isMaxLength(256)).annotate({
  identifier: "RequestId",
  description: "An idempotency key chosen by the caller: a second request with the same key is not queued again.",
})

export { generatedId, MachineNamePattern }

export const ProjectId = Schema.String.check(Schema.isPattern(generatedId("prj")))

export type ProjectId = typeof ProjectId.Type

export const SessionId = Schema.String.check(Schema.isPattern(qualified(generatedBody("ses"))))

export type SessionId = typeof SessionId.Type

export const SessionReference = Schema.String.check(Schema.isPattern(qualified("ses_[0-9A-Za-z]{1,26}")))

export const MachineName = Schema.String.check(Schema.isPattern(MachineNamePattern))

export type MachineName = typeof MachineName.Type

export const SessionPrefix = /^ses_[0-9A-Za-z]{1,26}$/

export const address = (machine: string, id: string) => `${machine}/${id}`

export const parseAddress = (ref: string): { readonly machine?: string; readonly id: string } => {
  const at = ref.indexOf("/")

  return at <= 0 ? { id: ref } : { machine: ref.slice(0, at), id: ref.slice(at + 1) }
}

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
