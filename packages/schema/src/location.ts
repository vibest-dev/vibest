import { Schema } from "effect"

import { GuidedError } from "./guided-error.ts"

export * as Location from "./location.ts"

const KEYS = {
  session: "location[session]",
  project: "location[project]",
  folder: "location[folder]",
} as const

export const Query = Schema.Struct({
  [KEYS.session]: Schema.optional(Schema.String).annotateKey({ description: "A session's id: its worktree" }),
  [KEYS.project]: Schema.optional(Schema.String).annotateKey({ description: "A project's id: its repository" }),
  [KEYS.folder]: Schema.optional(Schema.String).annotateKey({
    description: "A project's id: its vibest folder (notes.md, artifacts/, …)",
  }),
})

export type Query = typeof Query.Type

export type Ref =
  | { readonly type: "session"; readonly sessionId: string }
  | { readonly type: "project"; readonly projectId: string }
  | { readonly type: "folder"; readonly projectId: string }

export const refOf = (query: Query): Ref | undefined => {
  const session = query[KEYS.session]
  const project = query[KEYS.project]
  const folder = query[KEYS.folder]

  if ([session, project, folder].filter((id) => id !== undefined).length !== 1) return undefined

  if (session !== undefined) return { type: "session", sessionId: session }

  if (project !== undefined) return { type: "project", projectId: project }

  return folder === undefined ? undefined : { type: "folder", projectId: folder }
}

export const Info = Schema.Union([
  Schema.Struct({ type: Schema.Literal("session"), sessionId: Schema.String, directory: Schema.String }),
  Schema.Struct({ type: Schema.Literal("project"), projectId: Schema.String, directory: Schema.String }),
  Schema.Struct({ type: Schema.Literal("folder"), projectId: Schema.String, directory: Schema.String }),
]).annotate({ identifier: "LocationInfo" })

export type Info = typeof Info.Type

export class LocationNotFound extends GuidedError<LocationNotFound>()(
  "LocationNotFound",
  { sessionId: Schema.optional(Schema.String), projectId: Schema.optional(Schema.String) },
  404,
  (e) => ({
    message:
      e.sessionId !== undefined
        ? `no session ${e.sessionId} here`
        : e.projectId !== undefined
          ? `no project ${e.projectId} here`
          : "a location names exactly one of location[session], location[project] or location[folder]",
    action:
      "Name one session (location[session]=ses_…) or project (location[project] or location[folder]=prj_…) this environment knows; nothing was read.",
  }),
) {}
