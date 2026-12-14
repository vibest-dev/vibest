import { Text } from "@vibest/schema/text"
import { Editor, EditorState, TextView, v_flex } from "gpui-base"
import { type Color, type Element } from "gpui-kit"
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

export const markdownView = (id: string, text: string, color: Color, size: number): Element =>
  v_flex()
    .id(`${id}-scroll`)
    .size_full()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(20)
    .py(16)
    .text_size(size)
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

export const codeView = (state: EditorState): Element => {
  const fontFamily = terminalFont()
  const editor = Editor.new(state).text_size(terminalFontSize()).flex_1().min_h(0)

  return v_flex()
    .size_full()
    .min_h(0)
    .on_mouse_down("left", (_e, clicked) => clicked.stop_propagation())
    .child(fontFamily !== "" ? editor.font_family(fontFamily) : editor)
}

export const editorState = (path: string, text: string, options?: EditorStateOptions): EditorState => {
  const t = theme()
  const ext = (path.includes(".") ? (path.split(".").pop() ?? "txt") : "txt").toLowerCase()
  const language = options?.languageOverride ?? LANG.get(ext) ?? ext
  const fontFamily = terminalFont()

  const init: Parameters<typeof EditorState.new>[0] = {
    language,
    readonly: true,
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
  }

  if (fontFamily !== "") init.font_family = fontFamily

  return EditorState.new(init)
}
