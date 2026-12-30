import type { Drawn } from "./surface.ts"

const MAX_LINES = 4
const CHAR_WIDTH_PX = 7.8
const CODE_CHAR_WIDTH_PX = 8.4
const MIN_COLS = 20

export interface CutWords {
  readonly kept: readonly Drawn[]
  readonly isCut: boolean
}

type Block =
  | { readonly kind: "heading"; readonly raw: string; readonly text: string }
  | { readonly kind: "bullet"; readonly mark: string; readonly text: string }
  | { readonly kind: "code"; readonly fence: string; readonly lines: readonly string[] }
  | { readonly kind: "rule"; readonly raw: string }
  | { readonly kind: "para"; readonly text: string }

const isWideCodePoint = (cp: number): boolean =>
  cp >= 0x1100 &&
  (cp <= 0x115f ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x3247 && cp !== 0x303f) ||
    (cp >= 0x3250 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4c6) ||
    (cp >= 0xa960 && cp <= 0xa97c) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6b) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd))

const charCols = (ch: string): number => {
  const cp = ch.codePointAt(0)

  return cp !== undefined && isWideCodePoint(cp) ? 2 : 1
}

const stripInlineMarkdown = (text: string): string =>
  text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")

const visibleCols = (text: string): number => {
  let width = 0

  for (const ch of stripInlineMarkdown(text)) width += charCols(ch)

  return width
}

const wrapLineEnds = (text: string, cols: number): number[] => {
  const trimmed = text.trim()

  if (trimmed === "") return []

  const limit = Math.max(MIN_COLS, cols)
  const ends: number[] = []
  let currentLen = 0
  let lastEnd = 0

  const place = (start: number, token: string, width: number): void => {
    if (width <= limit) {
      currentLen = width
      lastEnd = start + token.length

      return
    }

    let offset = start

    for (const ch of token) {
      const w = charCols(ch)

      if (currentLen > 0 && currentLen + w > limit) {
        ends.push(offset)
        currentLen = 0
      }

      offset += ch.length
      currentLen += w
      lastEnd = offset
    }
  }

  for (const match of trimmed.matchAll(/\S+/g)) {
    const token = match[0]
    const start = match.index
    const width = visibleCols(token)

    if (currentLen === 0) {
      place(start, token, width)
    } else if (currentLen + 1 + width <= limit) {
      currentLen += 1 + width
      lastEnd = start + token.length
    } else {
      ends.push(lastEnd)
      currentLen = 0
      place(start, token, width)
    }
  }

  if (currentLen > 0) ends.push(lastEnd)

  return ends
}

const sliceWrapped = (text: string, cols: number, maxLines: number) => {
  const trimmed = text.trim()
  const ends = wrapLineEnds(trimmed, cols)

  if (ends.length === 0) return { text: "", lines: 0 }

  if (ends.length <= maxLines) return { text: trimmed, lines: ends.length }

  return { text: trimmed.slice(0, ends[maxLines - 1] ?? trimmed.length).trimEnd(), lines: ends.length }
}

const FENCE_RE = /^(`{3,}|~{3,})(.*)$/
const RULE_RE = /^(?:---+|\*\*\*+|___+)$/
const HEADING_RE = /^(#{1,6})\s+(.*)$/
const BULLET_RE = /^([-*+]|\d+\.)\s+(.*)$/

const isSpecialLine = (line: string): boolean =>
  line === "" || FENCE_RE.test(line) || RULE_RE.test(line) || HEADING_RE.test(line) || BULLET_RE.test(line)

const parseBlocks = (markdown: string): Block[] => {
  const rawLines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks: Block[] = []

  for (let i = 0; i < rawLines.length;) {
    const trimmed = rawLines[i]!.trim()

    if (trimmed === "") {
      i++
      continue
    }

    const fence = FENCE_RE.exec(trimmed)

    if (fence) {
      const marker = fence[1]!
      const lines: string[] = []

      for (i++; i < rawLines.length && !rawLines[i]!.trim().startsWith(marker); i++) lines.push(rawLines[i]!)

      if (i < rawLines.length) i++

      blocks.push({ kind: "code", fence: `${marker}${fence[2]!.trim()}`, lines })
      continue
    }

    if (RULE_RE.test(trimmed)) {
      blocks.push({ kind: "rule", raw: trimmed })
      i++
      continue
    }

    const heading = HEADING_RE.exec(trimmed)

    if (heading) {
      blocks.push({ kind: "heading", raw: heading[1]!, text: heading[2]!.trim() })
      i++
      continue
    }

    const bullet = BULLET_RE.exec(trimmed)

    if (bullet) {
      blocks.push({ kind: "bullet", mark: bullet[1]!, text: bullet[2]!.trim() })
      i++
      continue
    }

    const paraLines = [trimmed]

    for (i++; i < rawLines.length && !isSpecialLine(rawLines[i]!.trim()); i++) paraLines.push(rawLines[i]!.trim())

    blocks.push({ kind: "para", text: paraLines.join(" ") })
  }

  return blocks
}

const renderBlock = (block: Block): string => {
  switch (block.kind) {
    case "heading":
      return `${block.raw} ${block.text}`

    case "bullet":
      return `${block.mark} ${block.text}`

    case "rule":
      return block.raw

    case "para":
      return block.text

    case "code": {
      const marker = block.fence.startsWith("~") ? "~~~" : "```"

      return `${block.fence}\n${block.lines.join("\n")}\n${marker}`
    }
  }
}

const isBoldHeading = (text: string): boolean => /^\*\*[^*\n]+\*\*$/.test(text.trim())

const isDangling = (block: Block): boolean =>
  block.kind === "heading" || block.kind === "rule" || (block.kind === "para" && isBoldHeading(block.text))

const cutMarkdown = (
  markdown: string,
  cols: number,
  codeCols: number,
  budget: { left: number; cut: boolean },
): string | null => {
  const blocks = parseBlocks(markdown)

  if (blocks.length === 0) return null

  const kept: Block[] = []
  const codeWidth = Math.max(MIN_COLS, codeCols)
  const codeSpan = (line: string): number => Math.max(1, Math.ceil(Math.max(1, visibleCols(line)) / codeWidth))

  for (let at = 0; at < blocks.length; at++) {
    const block = blocks[at]!

    if (budget.left <= 0) {
      budget.cut = true
      break
    }

    if (block.kind === "rule") {
      kept.push(block)
      budget.left = Math.max(0, budget.left - 1)
      continue
    }

    if (block.kind === "heading" || (block.kind === "para" && isBoldHeading(block.text))) {
      const lineCount = Math.max(1, wrapLineEnds(block.text, cols).length)

      if ((budget.left < 3 && at + 1 < blocks.length) || lineCount >= budget.left) {
        budget.cut = true
        budget.left = 0
        break
      }

      kept.push(block)
      budget.left -= lineCount
      continue
    }

    if (block.kind === "bullet" || block.kind === "para") {
      const width = block.kind === "bullet" ? Math.max(MIN_COLS, cols - 3) : cols
      const sliced = sliceWrapped(block.text, width, budget.left)
      const take = Math.min(Math.max(1, sliced.lines), budget.left)

      if (sliced.lines > budget.left) budget.cut = true

      kept.push(block.kind === "bullet" ? { ...block, text: sliced.text } : { kind: "para", text: sliced.text })
      budget.left -= take
      continue
    }

    const spans = block.lines.map(codeSpan)
    const needed = spans.reduce((sum, n) => sum + n, 0)

    if (needed <= budget.left) {
      kept.push(block)
      budget.left -= Math.max(1, needed)
    } else if (budget.left === MAX_LINES) {
      const keptCode: string[] = []

      for (let idx = 0; idx < block.lines.length; idx++) {
        const span = spans[idx]!

        if (span > budget.left) {
          budget.cut = true
          budget.left = 0
          break
        }

        keptCode.push(block.lines[idx]!)
        budget.left -= span
      }

      if (keptCode.length > 0) kept.push({ ...block, lines: keptCode })
    } else {
      budget.cut = true
      budget.left = 0
      break
    }
  }

  if (budget.cut) {
    while (kept.length > 0 && isDangling(kept.at(-1)!)) kept.pop()
  }

  return kept.length === 0 ? null : budget.cut ? kept.map(renderBlock).join("\n\n") : markdown
}

const hasVisibleContent = (node: Drawn): boolean => {
  if (node.kind === "text") return node.text.trim() !== ""

  if (node.kind === "divider") return false

  if (node.kind === "card") return hasVisibleContent(node.child)

  if (node.kind === "column" || node.kind === "row") return node.children.some(hasVisibleContent)

  return true
}

export const cutLeadingWords = (nodes: readonly Drawn[], widthPx: number): CutWords => {
  if (nodes.length === 0) return { kept: [], isCut: false }

  const width = Math.max(160, widthPx)
  const cols = Math.max(MIN_COLS, Math.floor(width / CHAR_WIDTH_PX))
  const codeCols = Math.max(MIN_COLS, Math.floor((width - 24) / CODE_CHAR_WIDTH_PX))
  const budget = { left: MAX_LINES, cut: false }

  const visit = (list: readonly Drawn[]): Drawn[] => {
    const out: Drawn[] = []

    for (const node of list) {
      if (budget.left <= 0) {
        if (hasVisibleContent(node)) budget.cut = true

        continue
      }

      if (node.kind === "divider") {
        out.push(node)
        budget.left = Math.max(0, budget.left - 1)
      } else if (node.kind === "card") {
        const inner = visit([node.child])

        if (inner.length > 0) out.push({ ...node, child: inner[0]! })
      } else if (node.kind === "column" || node.kind === "row") {
        const inner = visit(node.children)

        if (inner.length > 0) out.push({ ...node, children: inner })
      } else if (node.kind === "text") {
        if (node.caption) {
          const sliced = sliceWrapped(node.text, cols + 6, budget.left)

          if (sliced.lines > budget.left) budget.cut = true

          if (sliced.text !== "") {
            out.push({ ...node, text: sliced.text })
            budget.left -= Math.min(Math.max(1, sliced.lines), budget.left)
          }
        } else {
          const cutText = cutMarkdown(node.text, cols, codeCols, budget)

          if (cutText !== null) out.push({ ...node, text: cutText })
        }
      } else {
        out.push(node)
      }
    }

    return out
  }

  const kept = visit(nodes)

  if (budget.cut) {
    while (kept.length > 0) {
      const last = kept.at(-1)!

      if (last.kind === "divider" || (last.kind === "text" && last.text.trim() === "")) kept.pop()
      else break
    }
  }

  return { kept: budget.cut ? kept : nodes, isCut: budget.cut }
}
