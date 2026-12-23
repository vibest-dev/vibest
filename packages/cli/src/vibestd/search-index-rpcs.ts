import { Search } from "@vibest/schema/search"
import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

const Conversation = Schema.Struct({
  harness: Schema.String,
  userHome: Schema.String,
  directory: Schema.String,
  harnessSessionId: Schema.String,
})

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
    payload: { sessionId: Schema.String, conversation: Schema.UndefinedOr(Conversation) },
  }),
  Rpc.make("newest", {
    payload: { query: Schema.String, sessions: Schema.Int },
    success: Schema.Array(Found),
  }),
)
