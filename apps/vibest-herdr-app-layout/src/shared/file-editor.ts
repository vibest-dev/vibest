import { Text } from "@vibest/schema/text"
import { EditorState, TextView, type TextViewSelection, v_flex } from "gpui-base"
import { type Color, type Context, type Element } from "gpui-kit"
import { theme } from "herdr"

import { terminalFont, terminalFontSize } from "./text-size.ts"

export interface Loaded {
  state: EditorState | null
  markdown: string | null
  rawText: string | null
  imagePath: string | null
  message: string
}

export interface EditorStateOptions {
  readonly softWrap?: boolean
  readonly languageOverride?: string
}

export interface MarkdownHighlight {
  readonly start: number
  readonly end: number
  readonly color: Color
}

export interface MarkdownViewOptions {
  readonly highlights?: readonly MarkdownHighlight[]
  readonly onSelectionChange?: (selection: TextViewSelection | null, cx: Context) => void
}

export const markdownView = (
  id: string,
  text: string,
  color: Color,
  size: number,
  top = 16,
  options?: MarkdownViewOptions,
): Element => {
  let md = TextView.markdown(id, text).selectable(true)

  for (const h of options?.highlights ?? []) {
    md = md.highlight_range(h.start, h.end, h.color)
  }

  if (options?.onSelectionChange) {
    md = md.on_selection_change(options.onSelectionChange)
  }

  return v_flex()
    .id(`${id}-scroll`)
    .size_full()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(16)
    .pt(top)
    .pb(16)
    .text_size(size)
    .text_color(color)
    .line_height("22px")
    .child(md)
}

export const isMarkdown = (path: string): boolean => /\.(md|markdown|mdx)$/i.test(path)

const LANG = new Map<string, string>([
  ["ts", "js"],
  ["tsx", "js"],
  ["mts", "js"],
  ["cts", "js"],
  ["jsx", "js"],
  ["mjs", "js"],
  ["cjs", "js"],
  ["toml", "yaml"],
  ["yml", "yaml"],
  ["jsonc", "json"],
  ["svelte", "html"],
  ["vue", "html"],
  ["md", "markdown"],
  ["markdown", "markdown"],
  ["mdx", "markdown"],
  ["zsh", "bash"],
  ["sh", "bash"],
])

const MAX_CHARS = 400000

export const editorState = (path: string, text: string, options?: EditorStateOptions): EditorState => {
  const t = theme()
  const ext = (path.includes(".") ? (path.split(".").pop() ?? "txt") : "txt").toLowerCase()
  const language = options?.languageOverride ?? LANG.get(ext) ?? ext

  return EditorState.new({
    language,
    readonly: true,
    font_family: terminalFont(),
    font_size: terminalFontSize(),
    value: Text.cut(text, MAX_CHARS, "\n… (file truncated)"),
    soft_wrap: options?.softWrap ?? true,
    syntax: {
      keyword: t.ansi5,
      string: t.ansi2,
      comment: t.dim,
      function: t.ansi4,
      type: t.ansi3,
      number: t.ansi1,
      constant: t.ansi6,
      variable: t.foreground,
      operator: t.ansi6,
      punctuation: t.muted,
      boolean: t.ansi1,
      "string.escape": t.ansi6,
      heading: t.ansi4,
      strong: t.foreground,
      emphasis: t.ansi5,
      code: t.ansi2,
      quote: t.muted,
      list: t.ansi6,
      link: t.accent ?? t.ansi4,
    },
  })
}
