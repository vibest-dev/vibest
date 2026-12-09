import type { PageRequest } from "@vibest/schema/page"
import type { SqlClient, Statement } from "effect/sql"

export const pageAfter = (
  sql: SqlClient.SqlClient,
  page: PageRequest | undefined,
  first: string,
  second: string,
  direction: ">" | "<" = ">",
): ReadonlyArray<Statement.Fragment> => {
  if (page?.after === undefined) return []
  const [value, tie] = page.after
  const [a, b, op] = [sql.literal(first), sql.literal(second), sql.literal(direction)]

  return [sql`(${a} ${op} ${value!} OR (${a} = ${value!} AND ${b} ${op} ${tie!}))`]
}

export const pageLimit = (sql: SqlClient.SqlClient, page: PageRequest | undefined) =>
  page === undefined ? sql`` : sql`LIMIT ${page.limit + 1}`
