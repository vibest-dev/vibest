import { Link, createFileRoute, notFound } from "@tanstack/react-router"
import { sections } from "virtual:docs"

export const Route = createFileRoute("/$section/$page")({
  loader: async ({ params }) => {
    const page = sections
      .flatMap((section) => section.pages)
      .find((candidate) => candidate.section === params.section && candidate.page === params.page)

    if (!page) throw notFound()

    return (await page.load()).default
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData ? `${loaderData.title} | vibest` : "vibest" }] }),
  component: () => {
    const doc = Route.useLoaderData()

    return (
      <div className="docs">
        <details className="sidebar" open>
          <summary>Menu</summary>
          {sections.map((section) => (
            <section key={section.title}>
              <h2>{section.title}</h2>
              <ul>
                {section.pages.map((page) => (
                  <li key={page.page}>
                    <Link
                      to="/$section/$page"
                      params={{ section: page.section, page: page.page }}
                      activeProps={{ className: "active" }}
                    >
                      {page.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </details>
        <main className="doc" dangerouslySetInnerHTML={{ __html: doc.html }} />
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
