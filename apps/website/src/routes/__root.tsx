import geist from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url"
import { HeadContent, Scripts, createRootRoute } from "@tanstack/react-router"
import { useEffect, type ReactNode } from "react"

import { Footer } from "../footer"
import { Nav } from "../nav"
import { NotFound } from "../not-found"

import css from "../site.css?url"

const Shell = ({ children }: { readonly children: ReactNode }) => {
  useEffect(() => {
    document.documentElement.classList.add("ready")
  }, [])

  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <Nav />
        {children}
        <Footer />
        <Scripts />
      </body>
    </html>
  )
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "color-scheme", content: "light dark" },
      {
        name: "description",
        content: "Local first. Works with the coding agents you already have.",
      },
    ],
    links: [
      { rel: "preload", href: geist, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: Shell,
  notFoundComponent: NotFound,
})
