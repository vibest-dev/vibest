import { Attention } from "@vibest/schema/attention"
import { NoSuchSession, NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { cli, TEXT_HELP } from "../cli.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { BooleanFromQuery } from "../schemas.ts"

const refParam = { ref: Schema.String }

const ITEM_REF = { name: "id", help: "An attention item id (att_…), or a unique prefix of one" }

const LOOKUP_ERRORS = [Forbidden, NotInRepository, Attention.NoSuchAttention, Attention.AmbiguousAttention] as const

export const AttentionGroup = HttpApiGroup.make("server.attention")
  .add(
    HttpApiEndpoint.post("attention.open", "/api/attention", {
      payload: Attention.OpenInput,
      success: Attention.Info,
      error: [Forbidden, NotInRepository, Attention.InvalidAttention],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "attention.open",
        summary: "Ask the user for a decision, review or unblock",
        override: cli({
          command: "attention open",
          about:
            "Ask the user for a decision, a review or help with a blocker. From a session the item names that session, and the user's answer comes to it as a message",
          args: ["summary"],
          fields: {
            summary: "What the user needs to decide or do",
            issue: "The issue it is about: its number (1 or I-1) or id (iss_…)",
          },
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("attention.reply", "/api/attention/:ref/reply", {
      params: refParam,
      payload: Schema.Struct({ message: Schema.String, directory: Schema.optional(Schema.String) }),
      success: Attention.Info,
      error: [...LOOKUP_ERRORS, Attention.InvalidAttention, NoSuchSession],
    })
      .middleware(UserMiddleware)
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "attention.reply",
          summary: "Answer an attention item's session",
          override: cli({
            command: "attention reply",
            about:
              "Answer an open item: the message goes to its session as yours, and the item is resolved. Only the user runs this",
            args: ["ref", "message"],
            fields: { ref: ITEM_REF, message: { help: TEXT_HELP, stdin: true } },
            hide: ["directory"],
          }),
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("attention.resolve", "/api/attention/resolve", {
      payload: Attention.ResolveInput,
      success: Schema.Array(Attention.Info),
      error: [...LOOKUP_ERRORS, Attention.InvalidAttention],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "attention.resolve",
        summary: "Resolve attention items",
        override: cli({
          command: "attention resolve",
          about:
            "Close an item without answering it (an agent withdraws its own question once it no longer needs it), or, for the user, every open item with --all",
          args: ["id"],
          fields: { id: ITEM_REF, all: "Every open item of this project (the user only)" },
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("attention.list", "/api/attention", {
      query: { all: Schema.optional(BooleanFromQuery) },
      success: Schema.Array(Attention.Info),
      error: [Forbidden, NotInRepository],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "attention.list",
        summary: "List attention items",
        override: cli({
          command: "attention ls",
          about: "This project's open items, the most recently changed first",
          fields: { all: "Resolved items too" },
        }),
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "attention" }))
