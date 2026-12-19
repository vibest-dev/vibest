import { Schema } from "effect"

export * as Web from "./web.ts"

export const OpenInput = Schema.Struct({
  next: Schema.String.check(Schema.isStartingWith("/web/")).annotate({
    description: "The web UI page to open after signing in, such as /web/ (Home)",
  }),
}).annotate({ identifier: "WebOpenInput" })

export const Opened = Schema.Struct({
  url: Schema.String.annotate({
    description: "A one-time link, valid for 60 seconds, that signs a browser in and opens next",
  }),
}).annotate({ identifier: "WebOpened" })
