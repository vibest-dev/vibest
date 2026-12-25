import { Effect, Option, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"

import { Id as EnvironmentId } from "./environment-id.ts"
import { GuidedError } from "./error.ts"
import { Id as SessionId } from "./session-id.ts"

export class InvalidCursor extends GuidedError<InvalidCursor>()(
  "InvalidCursor",
  { cursor: Schema.String },
  400,
  (e) => ({
    message: `cursor ${e.cursor} is not one this list gave`,
    action: "List again without the cursor and page with the cursor that answer gives.",
  }),
) {}

export const PageCursor = Schema.Struct({ next: Schema.optional(Schema.String) }).annotate({ identifier: "PageCursor" })

export const DEFAULT_LIMIT = 50

export const MAX_LIMIT = 500

export type Anchor = ReadonlyArray<string | number>

export interface PageRequest {
  readonly limit: number
  readonly after?: Anchor | undefined
}

export interface Paged<A> {
  readonly data: ReadonlyArray<A>
  readonly next?: Anchor | undefined
}

const AnchorJson = Schema.fromJsonString(Schema.Array(Schema.Union([Schema.String, Schema.Number])))

const encodeAnchor = Schema.encodeSync(AnchorJson)

const decodeAnchor = Schema.decodeUnknownOption(AnchorJson)

export const encodeCursor = (anchor: Anchor) => Base64Url.encode(encodeAnchor(anchor))

const SessionTie = Schema.Tuple([Schema.Number, SessionId, EnvironmentId])

const decodeSessionTie = Schema.decodeUnknownOption(SessionTie)

export const sessionTie = (anchor: Anchor | undefined) =>
  anchor === undefined ? undefined : Option.getOrUndefined(decodeSessionTie(anchor))

export const decodeCursor = (cursor: string) => {
  const text = Base64Url.decodeString(cursor)

  if (Result.isFailure(text)) return undefined
  const after = decodeAnchor(text.success)

  return Option.isNone(after) ? undefined : after.value
}

export const pageRequest = (query: { readonly limit?: number | undefined; readonly cursor?: string | undefined }) =>
  Effect.gen(function* () {
    const limit = query.limit ?? DEFAULT_LIMIT

    if (query.cursor === undefined) return { limit } satisfies PageRequest
    const text = Base64Url.decodeString(query.cursor)
    const after = Result.isSuccess(text) ? decodeAnchor(text.success) : undefined

    if (after === undefined || Option.isNone(after)) return yield* new InvalidCursor({ cursor: query.cursor })

    return { limit, after: after.value } satisfies PageRequest
  })

export const pageOf = <A>(rows: ReadonlyArray<A>, limit: number, anchorOf: (row: A) => Anchor): Paged<A> =>
  rows.length > limit ? { data: rows.slice(0, limit), next: anchorOf(rows[limit - 1]!) } : { data: rows }

export const pageReply = <A>(page: Paged<A>) => ({
  data: page.data,
  cursor: page.next === undefined ? {} : { next: encodeCursor(page.next) },
})
