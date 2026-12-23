import { createFileRoute } from "@tanstack/react-router"
import { Schema } from "effect"

import { SearchView } from "../views/search.tsx"

function Search() {
  const { query = "" } = Route.useSearch()

  return <SearchView key={query} query={query} />
}

export const Route = createFileRoute("/search")({
  component: Search,
  validateSearch: Schema.toStandardSchemaV1(Schema.Struct({ query: Schema.optional(Schema.String) })),
})
