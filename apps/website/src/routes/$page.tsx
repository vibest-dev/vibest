import { Link, createFileRoute, notFound } from "@tanstack/react-router"
import { pages } from "virtual:docs"

import { canonical } from "../site"

export const Route = createFileRoute("/$page")({
  loader: async ({ params }) => {
    const page = pages.find((candidate) => candidate.page === params.page)

    if (!page) throw notFound()

    return (await page.load()).default
  },
  head: ({ loaderData, params }) => ({
    meta: [{ title: loaderData ? `${loaderData.title} | Vibest` : "Vibest" }],
    links: loaderData ? [canonical(`/${params.page}`)] : [],
  }),
  component: () => {
    const doc = Route.useLoaderData()

    return (
      <div className="docs wrap">
        <details className="sidebar" open>
          <summary>Menu</summary>
          <ul>
            {pages.map((page) => (
              <li key={page.page}>
                <Link
                  to="/$page"
                  params={{ page: page.page }}
                  className="page"
                  activeProps={{ "aria-current": "page" }}
                >
                  {page.title}
                </Link>
              </li>
            ))}
          </ul>
        </details>
        <main className="pane doc" dangerouslySetInnerHTML={{ __html: doc.html }} />
        <nav className="outline" aria-label="On this page">
          <p>On this page</p>
          <ul>
            {doc.headings.map((heading) => (
              <li key={heading.id} className={`level-${heading.level}`}>
                <a href={`#${heading.id}`}>{heading.text}</a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    )
  },
})
