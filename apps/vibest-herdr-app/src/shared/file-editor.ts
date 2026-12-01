import { EditorState, TextView, v_flex } from "gpui-base"
import { type Color, type Element } from "gpui-kit"
import { settings, theme } from "herdr"

import { PANE_TEXT_X, PANE_TEXT_Y } from "./metrics.ts"
import { fontSize } from "./text-size.ts"

export interface Loaded {
  state: EditorState | null
  markdown: string | null
  message: string
}

export const codeFont = (): string => String(settings().font_family ?? "")

export const markdownView = (id: string, text: string, color: Color): Element =>
  v_flex()
    .id(`${id}-scroll`)
    .size_full()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(PANE_TEXT_X)
    .py(PANE_TEXT_Y)
    .font_family(codeFont())
    .text_size(fontSize())
    .text_color(color)
    .child(TextView.markdown(id, text).selectable(true))

export const isMarkdown = (path: string): boolean => /\.(md|markdown|mdx)$/i.test(path)

const LANG = new Map<string, string>([
  ["ts", "js"],
  ["tsx", "js"],
  ["mts", "js"],
  ["cts", "js"],
  ["jsx", "js"],
  ["mjs", "js"],
  ["toml", "yaml"],
  ["jsonc", "json"],
  ["svelte", "html"],
  ["vue", "html"],
])

const MAX_CHARS = 400000

export const editorState = (path: string, text: string): EditorState => {
  const t = theme()
  const ext = path.includes(".") ? (path.split(".").pop() ?? "txt") : "txt"

  return EditorState.new({
    language: LANG.get(ext) ?? ext,
    readonly: true,
    font_family: codeFont(),
    font_size: fontSize(),
    value: text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n… (file truncated)` : text,
    soft_wrap: true,
    syntax: {
      keyword: t.ansi5,
      string: t.ansi2,
      comment: t.dim,
      function: t.ansi4,
      type: t.ansi3,
      number: t.ansi1,
      constant: t.ansi6,
    },
  })
}
