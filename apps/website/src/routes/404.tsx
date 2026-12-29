import { createFileRoute } from "@tanstack/react-router"

import { NotFound } from "../not-found"

export const Route = createFileRoute("/404")({
  head: () => ({ meta: [{ title: "Page not found | Vibest" }] }),
  component: NotFound,
})
