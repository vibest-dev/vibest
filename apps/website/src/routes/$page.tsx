import { Link, createFileRoute, notFound } from "@tanstack/react-router"
import { pages } from "virtual:docs"

import { Footer } from "../footer"

const pageColors = ["var(--pi)", "var(--claude)", "var(--grok)", "var(--antigravity)", "var(--opencode)"] as const

const colorForIndex = (index: number) => pageColors[index % pageColors.length] ?? "var(--pi)"

export const Route = createFileRoute("/$page")({
  loader: async ({ params }) => {
    const page = pages.find((candidate) => candidate.page === params.page)

    if (!page) throw notFound()

    return (await page.load()).default
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData ? `${loaderData.title} | Vibest` : "Vibest" }] }),
  component: () => {
    const doc = Route.useLoaderData()
    const { page: currentPage } = Route.useParams()

    const currentIndex = Math.max(
      0,
      pages.findIndex((candidate) => candidate.page === currentPage),
    )

    return (
      <>
        <div className="docs">
          <details className="sidebar" open>
            <summary>Menu</summary>
            <ul>
              {pages.map((page, index) => (
                <li key={page.page}>
                  <Link
                    to="/$page"
                    params={{ page: page.page }}
                    className="page"
                    style={{ "--c": colorForIndex(index) }}
                    activeProps={{ "aria-current": "page" }}
                  >
                    {page.title}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
          <main
            className="doc"
            style={{ "--c": colorForIndex(currentIndex) }}
            dangerouslySetInnerHTML={{ __html: doc.html }}
          />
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
        <Footer className="on-black" />
      </>
    )
  },
})
