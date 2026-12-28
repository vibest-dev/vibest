import fs from "node:fs"
import path from "node:path"

import MarkdownIt from "markdown-it"
import { createHighlighter } from "shiki"
import type { Doc, Heading } from "virtual:docs"
import type { Plugin } from "vite"

const repository = "https://github.com/vibest-dev/vibest"

const published = ["getting-started", "install-with-an-agent"]

const languages = ["sh"]
const virtual = "virtual:docs"

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-")

export const docs = (root: string): Plugin => {
  const highlighter = createHighlighter({ themes: ["github-light", "github-dark"], langs: languages })
  const pages = published.map((page) => ({ page, file: path.join(root, `${page}.md`) }))

  const href = (from: string, link: string) => {
    if (/^([a-z]+:|#|\/)/i.test(link)) return link

    const [target = "", hash] = link.split("#")
    const file = path.resolve(path.dirname(from), target)
    const anchor = hash === undefined ? "" : `#${hash}`
    const linked = pages.find((page) => page.file === file)

    return linked
      ? `/${linked.page}${anchor}`
      : `${repository}/blob/main/${path.relative(path.dirname(root), file)}${anchor}`
  }

  const render = async (file: string, source: string): Promise<Doc> => {
    const shiki = await highlighter

    const md = new MarkdownIt({
      html: false,
      linkify: true,
      highlight: (code, lang) =>
        shiki.codeToHtml(code, {
          lang: languages.includes(lang) ? lang : "text",
          themes: { light: "github-light", dark: "github-dark" },
          defaultColor: "light-dark()",
        }),
    })

    const tokens = md.parse(source, {})
    const headings: Heading[] = []
    const seen = new Map<string, number>()

    for (const [index, token] of tokens.entries()) {
      if (token.type === "heading_open") {
        const text = tokens[index + 1]?.children?.map((child) => child.content).join("") ?? ""
        const base = slugify(text)
        const count = seen.get(base) ?? 0
        const id = count === 0 ? base : `${base}-${count}`

        seen.set(base, count + 1)
        token.attrSet("id", id)
        headings.push({ level: Number(token.tag.slice(1)), id, text })
      }

      for (const child of token.children ?? []) {
        const link = child.type === "link_open" ? child.attrGet("href") : null

        if (link) child.attrSet("href", href(file, String(link)))
      }
    }

    return {
      title: headings.find((heading) => heading.level === 1)?.text ?? path.basename(file, ".md"),
      html: md.renderer.render(tokens, md.options, {}),
      headings: headings.filter((heading) => heading.level === 2 || heading.level === 3),
    }
  }

  const title = (file: string) => fs.readFileSync(file, "utf8").match(/^# (.+)$/m)?.[1] ?? path.basename(file, ".md")

  return {
    name: "vibest-docs",
    resolveId: (source) => (source === virtual ? "\0" + virtual : undefined),
    load(source) {
      if (source !== "\0" + virtual) return undefined

      const entries = pages.map(({ page, file }) => {
        this.addWatchFile(file)

        return `{ page: ${JSON.stringify(page)}, title: ${JSON.stringify(title(file))}, load: () => import(${JSON.stringify(file)}) }`
      })

      return `export const pages = [${entries.join(", ")}]`
    },
    async transform(source, file) {
      if (!pages.some((page) => page.file === file)) return undefined

      return { code: `export default ${JSON.stringify(await render(file, source))}`, map: null }
    },
  }
}
