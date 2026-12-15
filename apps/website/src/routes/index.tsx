import { createFileRoute } from "@tanstack/react-router"

import { Landing } from "../landing/Landing"

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "vibest | One agent starts many, in the terminal you already use" }] }),
  component: Landing,
})
