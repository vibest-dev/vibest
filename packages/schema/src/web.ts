import { Schema } from "effect"

export * as Web from "./web.ts"

export const nextPattern = /^\/(?![/\\]|api(\/|$))/

export const OpenInput = Schema.Struct({
  next: Schema.String.check(Schema.isPattern(nextPattern)).annotate({
    description:
      "The web UI page to open after signing in: a path that starts with / but not // or /api, such as / (Home)",
  }),
}).annotate({ identifier: "WebOpenInput" })

export const Opened = Schema.Struct({
  url: Schema.String.annotate({
    description: "A one-time link, valid for 60 seconds, that signs a browser in and opens next",
  }),
}).annotate({ identifier: "WebOpened" })
