import fs from "node:fs"
import path from "node:path"
import url from "node:url"

import { defineConfig, type DefaultTheme } from "vitepress"

const docs = path.dirname(url.fileURLToPath(import.meta.resolve("@vibest/docs/package.json")))
const repository = "https://github.com/vibest-dev/vibest"
const excluded = ["testing"]

const outsideSite = (target: string) => {
  const relative = path.relative(docs, target)

  return relative.startsWith("..") || excluded.some((folder) => relative.startsWith(folder + path.sep))
}

const section = (folder: string, text: string): DefaultTheme.SidebarItem => ({
  text,
  collapsed: false,
  items: fs
    .readdirSync(path.join(docs, folder))
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => ({
      text: fs.readFileSync(path.join(docs, folder, file), "utf8").match(/^# (.+)$/m)?.[1] ?? file,
      link: `/${folder}/${file.slice(0, -".md".length)}`,
    })),
})

export default defineConfig({
  title: "vibest",
  description:
    "One coding agent starts many, on different harnesses, each in its own terminal of the runtime you already use.",
  srcDir: docs,
  srcExclude: excluded.map((folder) => `${folder}/**`),
  outDir: "dist",
  cleanUrls: true,
  appearance: "dark",
  lastUpdated: false,
  head: [["meta", { name: "theme-color", content: "#0E1218" }]],
  markdown: {
    html: false,
    config(md) {
      const render =
        md.renderer.rules.link_open ??
        ((tokens, index, options, _env, self) => self.renderToken(tokens, index, options))

      md.renderer.rules.link_open = (tokens, index, options, env, self) => {
        const href = tokens[index]?.attrGet("href")

        if (href && !/^([a-z]+:|#|\/)/i.test(href)) {
          const target = path.resolve(docs, path.dirname(env.relativePath), href)

          if (outsideSite(target)) {
            tokens[index]?.attrSet("href", `${repository}/blob/main/${path.relative(path.dirname(docs), target)}`)
          }
        }

        return render(tokens, index, options, env, self)
      }
    },
  },
  themeConfig: {
    siteTitle: "vibest",
    search: { provider: "local" },
    nav: [{ text: "Docs", link: "/features/entry" }],
    sidebar: [section("features", "Capabilities"), section("design", "Internals")],
    socialLinks: [{ icon: "github", link: repository }],
    outline: { level: [2, 3] },
  },
})
