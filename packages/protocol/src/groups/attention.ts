import { Attention } from "@vibest/schema/attention"
import { ProjectNotFound } from "@vibest/schema/project"
import { SessionNotFound } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { TEXT_HELP } from "../cli.ts"
import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"
import { BooleanFromQuery } from "../schemas.ts"

const refParam = {
  attentionId: Schema.String.annotate({ description: "An attention item id (att_…), or a unique prefix of one" }),
}

const ITEM_REF = { name: "id", help: "An attention item id (att_…), or a unique prefix of one" }

const LOOKUP_ERRORS = [Forbidden, ProjectNotFound, Attention.AttentionNotFound, Attention.AmbiguousAttention] as const

const endpoints = HttpApiGroup.make("server.attention").add(
  HttpApiEndpoint.post("attention.open", "/api/attention", {
    headers: ProjectHeaders,
    payload: Attention.OpenInput,
    success: Attention.Info,
    error: [Forbidden, ProjectNotFound, Attention.InvalidAttention],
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
          issueId: { name: "issue", help: "The issue it is about: its number (1 or I-1) or id (iss_…)" },
          ui: {
            help: "A file with the ui as A2UI Express, or - to read it from stdin (the attention skill says how)",
            file: true,
          },
        },
      },
    }),
  ),
  HttpApiEndpoint.get("attention.ui", "/api/attention/:attentionId/ui", {
    params: refParam,
    headers: ProjectHeaders,
    success: Attention.Messages,
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention],
  }).pipe(
    described("Compile an open item's ui", "agent", {
      description:
        "The A2UI v1.0 messages of an open item's ui, compiled from the source its agent wrote. A client that cannot draw them shows the summary",
    }),
  ),
  HttpApiEndpoint.post("attention.resolve", "/api/attention/resolve", {
    headers: ProjectHeaders,
    payload: Attention.ResolveInput,
    success: Page("AttentionResolvePage", Attention.Info),
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention, SessionNotFound],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Resolve attention items", "agent", {
        cli: {
          command: "attention resolve",
          output: "page",
          about:
            "End an item. With a message the user answers it: the message goes to the item's session as the user's. Without one the user dismisses it, or an agent withdraws its own once it no longer needs it; --all is every open item, for the user",
          args: ["attentionId", "message"],
          fields: {
            attentionId: ITEM_REF,
            message: { help: TEXT_HELP, stdin: true },
            all: "Every open item of this project (the user only)",
          },
        },
      }),
    ),
  HttpApiEndpoint.get("attention.list", "/api/attention", {
    headers: ProjectHeaders,
    query: {
      resolved: Schema.optional(BooleanFromQuery).annotateKey({ description: "Resolved items too" }),
      ...PageQuery,
    },
    success: Page("AttentionPage", Attention.Info),
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(
    described("List attention items", "agent", {
      cli: {
        command: "attention ls",
        output: "page",
        about:
          "This project's open items, or every project's outside a project, the most recently changed first, a page at a time: {data, cursor}; pass cursor.next as --cursor for the next page",
        fields: { resolved: { name: "all", help: "Resolved items too", default: false }, ...PAGE_FIELDS },
      },
    }),
  ),
)

export type AttentionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AttentionGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "attention",
      description:
        "Items that wait on the user: ask for a decision, review or unblock, list, read the ui, answer, resolve",
    }),
  )
