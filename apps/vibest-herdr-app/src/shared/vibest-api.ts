import type { DefinedEndpoint } from "@vibest/protocol/api"

type Operation<Id> = Extract<DefinedEndpoint, { readonly identifier: Id }>

type Value<S> = S extends { readonly Type: infer T } ? T : never

type Route<Id> = readonly [Operation<Id>["method"], Operation<Id>["path"]]

const routes = <const R extends { readonly [Id in keyof R]: Route<Id> }>(table: R): R => table

export const ROUTES = routes({
  "attention.list": ["GET", "/api/attention"],
  "attention.reply": ["POST", "/api/attention/:attentionId/reply"],
  "attention.resolve": ["POST", "/api/attention/resolve"],
  "event.subscribe": ["GET", "/api/event"],
  "harness.list": ["GET", "/api/harness"],
  "issue.list": ["GET", "/api/issue"],
  "machine.add": ["POST", "/api/machine"],
  "project.add": ["POST", "/api/project/location"],
  "project.archive": ["POST", "/api/project/:projectId/archive"],
  "project.current": ["GET", "/api/project/current"],
  "session.launch": ["POST", "/api/session/launch"],
  "session.seen": ["POST", "/api/session/:sessionId/seen"],
  "session.send": ["POST", "/api/session/:sessionId/send"],
  "watch.subscribe": ["GET", "/api/watch"],
})

export type OperationId = keyof typeof ROUTES

export type Params<Id extends OperationId> = Value<Operation<Id>["~Params"]>

export type Query<Id extends OperationId> = Value<Operation<Id>["~Query"]>

export type Payload<Id extends OperationId> = Value<Operation<Id>["~Payload"]>

export type Success<Id extends OperationId> = Value<Operation<Id>["~Success"]>

export interface Request<Id extends OperationId> {
  readonly params?: Params<Id>
  readonly query?: Query<Id>
  readonly payload?: Payload<Id>
}

type QueryValues = Readonly<Record<string, string | number | boolean | undefined>>

const queryText = (query: QueryValues): string => {
  const pairs = Object.entries(query)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)

  return pairs.length === 0 ? "" : `?${pairs.join("&")}`
}

export const target = <Id extends OperationId>(id: Id, request: Request<Id> = {}): string => {
  const params: Readonly<Record<string, string>> = request.params ?? {}
  const path = ROUTES[id][1].replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name]))

  return `${path}${queryText(request.query ?? {})}`
}
