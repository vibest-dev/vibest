const FENCE = "(`{3,}(?=[^`\\n]*$)|~{3,}).*\\n"

const BLOCKS = new RegExp(
  "^" +
    FENCE +
    "((?:.*\\n)*?) {0,3}\\1[`~]*[ \\t]*$|^[ \\t>*+\\-\\d.)]+" +
    FENCE +
    "(?:.*\\n)*?[ \\t>]*\\3[`~]*[ \\t]*$",
  "gm",
)

export const codeBlocks = (markdown: string): string[] =>
  [...markdown.replaceAll("\r\n", "\n").matchAll(BLOCKS)].flatMap(([, , code]) =>
    code?.trim() ? [code.slice(0, -1)] : [],
  )

export const plainSource = (text: string): string => {
  const lines = text.replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "")
  const kept = (space: string): string => space.replaceAll(" ", "&#32;").replaceAll("\t", "&#9;")

  return lines
    .replace(/[!-/:-@[-`{-~]/g, "\\$&")
    .replace(/^[ \t]+|[ \t]+$/gm, kept)
    .replaceAll("\n", "\\\n")
}
