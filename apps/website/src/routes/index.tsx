import { createFileRoute } from "@tanstack/react-router"

import { Landing } from "../landing/Landing"
import { canonical, origin } from "../site"

const title = "Vibest. The open source alternative to Claude and Cursor Projects."
const description = "Local first. Works with the coding agents you already have."

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:image", content: `${origin}/card.jpg` },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [canonical("/")],
  }),
  component: Landing,
})
