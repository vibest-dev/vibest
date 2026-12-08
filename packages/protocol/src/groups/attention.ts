import { Attention } from "@vibest/schema/attention"
import { NoSuchProject } from "@vibest/schema/project"
import { NoSuchSession, NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { TEXT_HELP } from "../cli.ts"
import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { BooleanFromQuery } from "../schemas.ts"

const refParam = { ref: Schema.String }

const ITEM_REF = { name: "id", help: "An attention item id (att_…), or a unique prefix of one" }

const LOOKUP_ERRORS = [
  Forbidden,
  NotInRepository,
  NoSuchProject,
  Attention.NoSuchAttention,
  Attention.AmbiguousAttention,
] as const

const endpoints = HttpApiGroup.make("server.attention").add(
  HttpApiEndpoint.post("attention.open", "/api/attention", {
    payload: Attention.OpenInput,
    success: Attention.Info,
    error: [Forbidden, NotInRepository, NoSuchProject, Attention.InvalidAttention],
  }).pipe(
    described("Ask the user for a decision, review or unblock", "agent", {
      cli: {
        command: "attention open",
        output: "object",
        about:
          "Ask the user for a decision, a review or help with a blocker. From a session the item names that session, and the user's answer comes to it as a message",
        args: ["summary"],
        fields: {
          summary: "What the user needs to decide or do",
          issue: "The issue it is about: its number (1 or I-1) or id (iss_…)",
        },
      },
    }),
  ),
  HttpApiEndpoint.post("attention.reply", "/api/attention/:ref/reply", {
    params: refParam,
    payload: Schema.Struct({ message: Schema.String, directory: Schema.optional(Schema.String) }),
    success: Attention.Info,
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention, NoSuchSession],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Answer an attention item's session", "user", {
        cli: {
          command: "attention reply",
          output: "object",
          about:
            "Answer an open item: the message goes to its session as yours, and the item is resolved. Only the user runs this",
          args: ["ref", "message"],
          fields: { ref: { ...ITEM_REF, nonEmpty: false }, message: { help: TEXT_HELP, stdin: true } },
          hide: ["directory"],
        },
      }),
    ),
  HttpApiEndpoint.post("attention.resolve", "/api/attention/resolve", {
    payload: Schema.Struct({ ...Attention.ResolveInput.fields, directory: Schema.optional(Schema.String) }),
    success: Schema.Array(Attention.Info),
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention],
  }).pipe(
    described("Resolve attention items", "agent", {
      cli: {
        command: "attention resolve",
        output: "array",
        about:
          "Close an item without answering it (an agent withdraws its own question once it no longer needs it), or, for the user, every open item with --all",
        args: ["id"],
        fields: { id: ITEM_REF, all: "Every open item of this project (the user only)" },
        hide: ["directory"],
      },
    }),
  ),
  HttpApiEndpoint.get("attention.list", "/api/attention", {
    query: { all: Schema.optional(BooleanFromQuery), directory: Schema.optional(Schema.String) },
    success: Schema.Array(Attention.Info),
    error: [Forbidden, NotInRepository, NoSuchProject],
  }).pipe(
    described("List attention items", "agent", {
      cli: {
        command: "attention ls",
        output: "array",
        about: "This project's open items, the most recently changed first",
        fields: { all: { help: "Resolved items too", default: false } },
        hide: ["directory"],
      },
    }),
  ),
)

export type AttentionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AttentionGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "attention" }))
