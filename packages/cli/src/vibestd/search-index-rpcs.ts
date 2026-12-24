import { SearchIndex } from "@vibest/core/search/search-index"
import { Search } from "@vibest/schema/search"
import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

const Found = Schema.Struct({
  sessionId: Schema.String,
  messageId: Schema.String,
  saidBy: Search.Speaker,
  saidAt: Schema.Number,
  text: Schema.String,
})

export const SearchIndexRpcs = RpcGroup.make(
  Rpc.make("known", {
    payload: { sessions: Schema.Array(Schema.String) },
    success: Schema.Array(Schema.String),
  }),
  Rpc.make("read", {
    payload: { current: SearchIndex.Current, turns: Schema.UndefinedOr(SearchIndex.Turns) },
    success: Schema.UndefinedOr(Schema.Number),
  }),
  Rpc.make("copies", {
    payload: { sessions: Schema.Array(SearchIndex.Current) },
    success: Schema.Array(SearchIndex.Copy),
  }),
  Rpc.make("newest", {
    payload: {
      query: Schema.String,
      sessions: Schema.Int,
      among: Schema.UndefinedOr(Schema.Array(Schema.String)),
    },
    success: Schema.Array(Found),
  }),
)
