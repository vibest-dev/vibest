import { HeadContent, Link, Scripts, createRootRoute } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { Nav } from "../nav"

import css from "../site.css?url"

const Shell = ({ children }: { readonly children: ReactNode }) => (
  <html lang="en" className="dark">
    <head>
      <HeadContent />
    </head>
    <body>
      <Nav />
      {children}
      <Scripts />
    </body>
  </html>
)

const NotFound = () => (
  <main className="missing">
    <h1>404</h1>
    <p>Page not found.</p>
    <Link to="/">Take me home</Link>
  </main>
)

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#0E1218" },
      {
        name: "description",
        content:
          "One coding agent starts many, on different harnesses, each in its own terminal of the runtime you already use.",
      },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: Shell,
  notFoundComponent: NotFound,
})
