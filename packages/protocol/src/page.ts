import { InvalidCursor, MAX_LIMIT } from "@vibest/schema/page"
import { Schema } from "effect"

import type { CliField } from "./cli.ts"

export { InvalidCursor }

export const PageQuery = {
  limit: Schema.optional(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_LIMIT),
    ),
  ).annotateKey({ description: `At most this many items (default 50, at most ${MAX_LIMIT})` }),
  cursor: Schema.optional(Schema.String.annotate({ description: "Continue after the previous page: its cursor.next" })),
}

export const PageCursor = Schema.Struct({ next: Schema.optional(Schema.String) }).annotate({ identifier: "PageCursor" })

const paged = <S extends Schema.Top, F extends Schema.Struct.Fields>(identifier: string, item: S, fields: F) =>
  Schema.Struct({ data: Schema.Array(item), cursor: PageCursor, ...fields }).annotate({ identifier })

export function Page<S extends Schema.Top>(identifier: string, item: S): ReturnType<typeof paged<S, {}>>
export function Page<S extends Schema.Top, const F extends Schema.Struct.Fields>(
  identifier: string,
  item: S,
  fields: F,
): ReturnType<typeof paged<S, F>>
export function Page(identifier: string, item: Schema.Top, fields: Schema.Struct.Fields = {}) {
  return paged(identifier, item, fields)
}

export const PAGE_FIELDS: Readonly<Record<"limit" | "cursor", CliField>> = {
  limit: { help: `At most this many items (default 50, at most ${MAX_LIMIT})`, integer: true },
  cursor: { help: "Continue after the previous page: its cursor.next" },
}
