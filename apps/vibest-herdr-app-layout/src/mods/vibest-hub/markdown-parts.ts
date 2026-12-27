export interface MarkdownPart {
  readonly source: string
  readonly code: string | null
}

const FENCE = "(`{3,}(?=[^`\\n]*$)|~{3,}).*\\n"

const BLOCKS = new RegExp(
  "^" +
    FENCE +
    "((?:.*\\n)*?) {0,3}\\1[`~]*[ \\t]*$|^[ \\t>*+\\-\\d.)]+" +
    FENCE +
    "(?:.*\\n)*?[ \\t>]*\\3[`~]*[ \\t]*$",
  "gm",
)

const REFERENCE = /^ {0,3}\[[^\]]+\]:/m
const UNCLOSED = /^[ \t>*+\-\d.)]*(`{3}|~{3})/m

export const escaped = (text: string): string =>
  text
    .trim()
    .replace(/[!-/:-@[-`{-~]/g, "\\$&")
    .replace(/[ \t]*\r?\n[ \t]*/g, "\\\n")

export const markdownParts = (markdown: string): MarkdownPart[] => {
  const source = markdown.replaceAll("\r\n", "\n")
  const whole = REFERENCE.test(source) || UNCLOSED.test(source.replace(BLOCKS, ""))
  const blocks = whole ? [] : [...source.matchAll(BLOCKS)].filter((block) => block[2]?.trim())
  let from = 0

  const parts = blocks.flatMap((block): MarkdownPart[] => {
    const before = source.slice(from, block.index)
    from = block.index + block[0].length

    return [
      { source: before, code: null },
      { source: block[0], code: block[2]!.slice(0, -1) },
    ]
  })

  return [...parts, { source: source.slice(from), code: null }].filter((part) => part.source.trim())
}
