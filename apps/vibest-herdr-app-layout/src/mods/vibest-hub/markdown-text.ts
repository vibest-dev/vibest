import { fenced } from "@vibest/state/automations"

const FENCE = "(`{3,}(?=[^`\\n]*$)|~{3,}).*\\n"

const BLOCKS = new RegExp(
  "^" +
    FENCE +
    "((?:.*\\n)*?) {0,3}\\1[`~]*[ \\t]*$|^[ \\t>*+\\-\\d.)]+" +
    FENCE +
    "(?:.*\\n)*?[ \\t>]*\\3[`~]*[ \\t]*$",
  "gm",
)

const FOLDED = /^ | {2}|\t/m

export const codeBlocks = (markdown: string): string[] =>
  [...markdown.replaceAll("\r\n", "\n").matchAll(BLOCKS)].flatMap(([, , code]) =>
    code?.trim() ? [code.slice(0, -1)] : [],
  )

const MARKUP = /[!-/:-@[-`{-~]/g

const breaks = (lines: string): string => lines.replaceAll("\n", "\\\n")

export const writtenSource = (text: string): string => {
  const lines = text.replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "")
  const kept = (space: string): string => space.replaceAll(" ", "&#32;").replaceAll("\t", "&#9;")

  return breaks(lines.replace(MARKUP, "\\$&").replace(/^[ \t]+|[ \t]+$/gm, kept))
}

export const plainSource = (text: string): string => {
  const lines = text.replace(/[ \t]*\r?\n/g, "\n").replace(/^\n+|\s+$/g, "")
  const several = lines.includes("\n")
  const shown = several ? lines : lines.trim()

  return (several ? FOLDED : /\t/).test(shown) ? fenced(shown) : breaks(shown.replace(MARKUP, "\\$&"))
}
