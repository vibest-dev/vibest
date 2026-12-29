import { createFileRoute } from "@tanstack/react-router"

import { Landing } from "../landing/Landing"

const title = "Vibest. Run projects, not sessions."

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { property: "og:title", content: title },
      {
        property: "og:description",
        content: "You talk to one agent, it starts the others, and they write to each other.",
      },
      { property: "og:image", content: "https://vibest.dev/card.jpg" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
})
