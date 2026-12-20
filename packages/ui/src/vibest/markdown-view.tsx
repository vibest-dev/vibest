import { cn } from "@vibest/ui/lib/utils"
import MarkdownIt from "markdown-it"
import * as React from "react"

const makeRender = (): ((source: string) => string) => {
  const markdown = new MarkdownIt({ html: false, linkify: true }).disable("image")

  markdown.core.ruler.push("source_line", (state) => {
    for (const token of state.tokens)
      if (token.block && token.map && token.nesting !== -1) token.attrSet("data-source-line", String(token.map[0] + 1))
  })

  return (source) => markdown.render(source)
}

interface MarkdownCache {
  render?: (source: string) => string
}

const markdown: MarkdownCache = {}

export const renderMarkdown = (source: string): string => (markdown.render ??= makeRender())(source)

const proseStyles = [
  "text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]",
  "[&_h1]:mt-2 [&_h1]:font-heading [&_h1]:font-semibold [&_h1]:text-3xl [&_h1]:text-foreground",
  "[&_h2]:mt-10 [&_h2]:font-heading [&_h2]:font-semibold [&_h2]:text-2xl [&_h2]:text-foreground",
  "[&_h3]:mt-8 [&_h3]:font-semibold [&_h3]:text-lg [&_h3]:text-foreground",
  "[&_h4]:mt-6 [&_h4]:font-medium [&_h4]:text-foreground",
  "[&>:first-child]:mt-0 [&_p]:mt-4 [&_li>p]:mt-0",
  "[&_ul]:my-4 [&_ul]:ms-6 [&_ul]:list-disc [&_ol]:my-4 [&_ol]:ms-6 [&_ol]:list-decimal [&_li]:mt-1.5",
  "[&_a]:font-medium [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4",
  "[&_strong]:font-medium [&_strong]:text-foreground",
  "[&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-[0.3rem] [&_:not(pre)>code]:py-[0.2rem] [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[.8125rem]",
  "[&_pre]:mt-4 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:border [&_pre]:bg-code [&_pre]:px-4 [&_pre]:py-3.5 [&_pre]:font-mono [&_pre]:text-[.8125rem] [&_pre]:text-code-foreground",
  "[&_blockquote]:mt-4 [&_blockquote]:border-s-2 [&_blockquote]:ps-6 [&_blockquote]:italic",
  "[&_hr]:my-8",
  "[&_table]:mt-4 [&_table]:w-full [&_table]:text-sm [&_tr]:border-b [&_th]:px-4 [&_th]:py-2 [&_th]:text-start [&_th]:font-medium [&_th]:text-foreground [&_td]:px-4 [&_td]:py-2",
].join(" ")

export function MarkdownView({
  source,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "children" | "dangerouslySetInnerHTML"> & { source: string }): React.ReactElement {
  const html = React.useMemo(() => renderMarkdown(source), [source])

  return (
    <div
      className={cn(proseStyles, className)}
      dangerouslySetInnerHTML={{ __html: html }}
      data-slot="markdown-view"
      {...props}
    />
  )
}
