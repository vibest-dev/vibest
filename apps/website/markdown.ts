import fs from "node:fs"
import path from "node:path"

import MarkdownIt from "markdown-it"
import { createHighlighter } from "shiki"
import type { Doc, Heading } from "virtual:docs"
import type { Plugin } from "vite"

const repository = "https://github.com/vibest-dev/vibest"

const sections = [
  { folder: "features", title: "Capabilities" },
  { folder: "design", title: "Internals" },
]

const languages = ["json", "markdown", "sh", "ts"]
const virtual = "virtual:docs"

const slugify = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u{300}-\u{36f}]/gu, "")
    .replace(/\p{Cc}/gu, "")
    .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1")
    .toLowerCase()

export const docs = (root: string): Plugin => {
  const highlighter = createHighlighter({ themes: ["github-dark"], langs: languages })
  const inSite = (file: string) => sections.some((section) => path.dirname(file) === path.join(root, section.folder))

  const href = (from: string, link: string) => {
    if (/^([a-z]+:|#|\/)/i.test(link)) return link

    const [target = "", hash] = link.split("#")
    const file = path.resolve(path.dirname(from), target)
    const anchor = hash === undefined ? "" : `#${hash}`
    const relative = path.relative(root, file)

    if (relative.startsWith("..") || relative.startsWith("testing" + path.sep)) {
      return `${repository}/blob/main/${path.relative(path.dirname(root), file)}${anchor}`
    }

    return relative.endsWith(".md") ? `/${relative.slice(0, -".md".length)}${anchor}` : link
  }

  const render = async (file: string, source: string): Promise<Doc> => {
    const shiki = await highlighter

    const md = new MarkdownIt({
      html: false,
      linkify: true,
      highlight: (code, lang) =>
        shiki.codeToHtml(code, { lang: languages.includes(lang) ? lang : "text", theme: "github-dark" }),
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

  const title = (file: string) =>
    fs
      .readFileSync(file, "utf8")
      .match(/^# (.+)$/m)?.[1]
      ?.replaceAll("`", "") ?? path.basename(file, ".md")

  return {
    name: "vibest-docs",
    resolveId: (source) => (source === virtual ? "\0" + virtual : undefined),
    load(source) {
      if (source !== "\0" + virtual) return undefined

      const tree = sections.map((section) => {
        const pages = fs
          .readdirSync(path.join(root, section.folder))
          .filter((name) => name.endsWith(".md"))
          .sort()
          .map((name) => {
            const file = path.join(root, section.folder, name)

            this.addWatchFile(file)

            return `{ section: ${JSON.stringify(section.folder)}, page: ${JSON.stringify(name.slice(0, -".md".length))}, title: ${JSON.stringify(title(file))}, load: () => import(${JSON.stringify(file)}) }`
          })

        return `{ title: ${JSON.stringify(section.title)}, pages: [${pages.join(", ")}] }`
      })

      return `export const sections = [${tree.join(", ")}]`
    },
    async transform(source, file) {
      if (!inSite(file) || !file.endsWith(".md")) return undefined

      return { code: `export default ${JSON.stringify(await render(file, source))}`, map: null }
    },
  }
}
