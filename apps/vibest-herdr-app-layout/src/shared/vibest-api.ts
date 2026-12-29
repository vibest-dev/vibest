import type { DefinedEndpoint } from "@vibest/protocol/api"
import { ENVIRONMENT_ID_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import type { Schema } from "effect"

import type { HttpRequest } from "./http-client.ts"

type Operation<Id> = Extract<DefinedEndpoint, { readonly identifier: Id }>

type Wire<C> =
  C extends Schema.toCodecJson<infer S>
    ? S["Encoded"]
    : C extends Schema.toCodecStringTree<infer S>
      ? S["Encoded"]
      : never

type Route<Id> = readonly [Operation<Id>["method"], Operation<Id>["path"]]

const routes = <const R extends { readonly [Id in keyof R]: Route<Id> }>(table: R): R => table

const ROUTES = routes({
  "agent.list": ["GET", "/api/agent"],
  "attention.list": ["GET", "/api/attention"],
  "attention.resolve": ["POST", "/api/attention/resolve"],
  "experimental.attention.ui": ["GET", "/api/experimental/attention/:attentionId/ui"],
  "automation.create": ["POST", "/api/automation"],
  "automation.list": ["GET", "/api/automation"],
  "automation.remove": ["DELETE", "/api/automation/:automationId"],
  "automation.pause": ["POST", "/api/automation/:automationId/pause"],
  "automation.resume": ["POST", "/api/automation/:automationId/resume"],
  "automation.runNow": ["POST", "/api/automation/:automationId/run-now"],
  "event.subscribe": ["GET", "/api/event"],
  "experimental.session.form.list": ["GET", "/api/experimental/session/:sessionId/form"],
  "experimental.session.form.reply": ["POST", "/api/experimental/session/:sessionId/form/:formId/reply"],
  "experimental.session.permission.list": ["GET", "/api/experimental/session/:sessionId/permission"],
  "experimental.session.permission.reply": ["POST", "/api/experimental/session/:sessionId/permission/:requestId/reply"],
  "experimental.usage.list": ["GET", "/api/experimental/usage"],
  "fs.directory.list": ["GET", "/api/fs/directory"],
  "harness.list": ["GET", "/api/harness"],
  "harness.models": ["GET", "/api/harness/:harness/model"],
  "issue.create": ["POST", "/api/issue"],
  "issue.get": ["GET", "/api/issue/:issueId"],
  "issue.list": ["GET", "/api/issue"],
  "issue.update": ["PATCH", "/api/issue/:issueId"],
  "environment.list": ["GET", "/api/environment"],
  "project.add": ["POST", "/api/project/location"],
  "project.archive": ["POST", "/api/project/:projectId/archive"],
  "project.clone": ["POST", "/api/project/clone"],
  "project.current": ["GET", "/api/project/current"],
  "project.list": ["GET", "/api/project"],
  "project.suggestion.list": ["GET", "/api/project/suggestion"],
  "server.ping": ["GET", "/api/server/ping"],
  "session.archive": ["POST", "/api/session/:sessionId/archive"],
  "session.get": ["GET", "/api/session/:sessionId"],
  "session.handoff": ["POST", "/api/session/:sessionId/handoff"],
  "session.launch": ["POST", "/api/session/launch"],
  "session.list": ["GET", "/api/session"],
  "session.markSeen": ["POST", "/api/session/:sessionId/mark-seen"],
  "session.send": ["POST", "/api/session/:sessionId/send"],
  "session.status": ["GET", "/api/session/status"],
  "session.stop": ["POST", "/api/session/:sessionId/stop"],
  "worktree.list": ["GET", "/api/worktree"],
})

export type OperationId = keyof typeof ROUTES

type Params<Id extends OperationId> = Wire<Operation<Id>["~Params"]>

type Query<Id extends OperationId> = Wire<Operation<Id>["~Query"]>

export type Payload<Id extends OperationId> = Wire<Operation<Id>["~Payload"]>

export type Success<Id extends OperationId> = Wire<Operation<Id>["~Success"]>

type Part<Key extends string, T> = [T] extends [never]
  ? { readonly [K in Key]?: never }
  : {} extends T
    ? { readonly [K in Key]?: T }
    : { readonly [K in Key]: T }

type Address<Id extends OperationId> = Part<"params", Params<Id>> & Part<"query", Query<Id>>

type Request<Id extends OperationId> = Address<Id> & Part<"payload", Payload<Id>>

type Args<R, Extra> = {} extends R ? [request?: R & Extra] : [request: R & Extra]

interface Target {
  readonly environmentId?: string
  readonly projectId?: string
}

export type RequestArgs<Id extends OperationId> = Args<Request<Id>, Target>

type QueryValues = Readonly<Record<string, string | number | boolean | undefined>>

const queryText = (query: QueryValues): string => {
  const pairs = Object.entries(query)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)

  return pairs.length === 0 ? "" : `?${pairs.join("&")}`
}

export const target = <Id extends OperationId>(id: Id, ...[request]: Args<Address<Id>, {}>): string => {
  const params: Readonly<Record<string, string>> = request?.params ?? {}
  const path = ROUTES[id][1].replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name]))

  return `${path}${queryText(request?.query ?? {})}`
}

export const requestFor = <Id extends OperationId>(
  auth: Record<string, string>,
  id: Id,
  ...[request]: RequestArgs<Id>
) => {
  const { environmentId, projectId } = request ?? {}

  const headers = {
    ...auth,
    ...(projectId !== undefined && { [PROJECT_HEADER]: projectId }),
    ...(environmentId !== undefined && { [ENVIRONMENT_ID_HEADER]: environmentId }),
  }

  const method = ROUTES[id][0]

  const init: HttpRequest =
    request?.payload === undefined
      ? { method, headers }
      : { method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(request.payload) }

  return { path: target(id, request), init }
}
