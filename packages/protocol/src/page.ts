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

export const PageWith = <S extends Schema.Top, F extends Schema.Struct.Fields>(
  identifier: string,
  item: S,
  fields: F,
) => Schema.Struct({ data: Schema.Array(item), cursor: PageCursor, ...fields }).annotate({ identifier })

export const Page = <S extends Schema.Top>(identifier: string, item: S) => PageWith(identifier, item, {})

export const PAGE_FIELDS: Readonly<Record<"limit" | "cursor", CliField>> = {
  limit: { help: `At most this many items (default 50, at most ${MAX_LIMIT})`, integer: true },
  cursor: { help: "Continue after the previous page: its cursor.next" },
}
