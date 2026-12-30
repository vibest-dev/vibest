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

  const pushLongToken = (start: number, token: string): void => {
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
    const end = start + token.length
    const width = visibleCols(token)

    if (currentLen === 0) {
      if (width <= limit) {
        currentLen = width
        lastEnd = end
      } else {
        pushLongToken(start, token)
      }

      continue
    }

    if (currentLen + 1 + width <= limit) {
      currentLen += 1 + width
      lastEnd = end
    } else {
      ends.push(lastEnd)
      currentLen = 0

      if (width <= limit) {
        currentLen = width
        lastEnd = end
      } else {
        pushLongToken(start, token)
      }
    }
  }

  if (currentLen > 0) ends.push(lastEnd)

  return ends
}

interface WrappedSlice {
  readonly text: string
  readonly lines: number
}

const sliceWrapped = (text: string, cols: number, maxLines: number): WrappedSlice => {
  const trimmed = text.trim()
  const ends = wrapLineEnds(trimmed, cols)

  if (ends.length === 0) return { text: "", lines: 0 }

  if (ends.length <= maxLines) return { text: trimmed, lines: ends.length }

  const cutAt = ends[maxLines - 1] ?? trimmed.length

  return { text: trimmed.slice(0, cutAt).trimEnd(), lines: ends.length }
}

const parseBlocks = (markdown: string): Block[] => {
  const rawLines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks: Block[] = []
  let i = 0

  while (i < rawLines.length) {
    const line = rawLines[i]!
    const trimmed = line.trim()

    if (trimmed === "") {
      i++
      continue
    }

    const fence = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)

    if (fence) {
      const marker = fence[1]!
      const lang = fence[2]!.trim()
      const codeLines: string[] = []

      i++

      while (i < rawLines.length && !rawLines[i]!.trim().startsWith(marker)) {
        codeLines.push(rawLines[i]!)
        i++
      }

      if (i < rawLines.length) i++

      blocks.push({ kind: "code", fence: `${marker}${lang}`, lines: codeLines })
      continue
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ kind: "rule", raw: trimmed })
      i++
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)

    if (heading) {
      blocks.push({ kind: "heading", raw: heading[1]!, text: heading[2]!.trim() })
      i++
      continue
    }

    const bullet = /^([-*+]|\d+\.)\s+(.*)$/.exec(trimmed)

    if (bullet) {
      blocks.push({ kind: "bullet", mark: bullet[1]!, text: bullet[2]!.trim() })
      i++
      continue
    }

    const paraLines: string[] = [trimmed]

    i++

    while (i < rawLines.length) {
      const next = rawLines[i]!.trim()

      if (
        next === "" ||
        /^(`{3,}|~{3,})/.test(next) ||
        /^(#{1,6})\s+/.test(next) ||
        /^([-*+]|\d+\.)\s+/.test(next) ||
        /^(?:---+|\*\*\*+|___+)$/.test(next)
      ) {
        break
      }

      paraLines.push(next)
      i++
    }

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

const isBoldHeading = (block: Block): block is Extract<Block, { kind: "para" }> =>
  block.kind === "para" && /^\*\*[^*\n]+\*\*$/.test(block.text.trim())

const isTrailingDanglingBlock = (block: Block): boolean =>
  block.kind === "heading" || block.kind === "rule" || isBoldHeading(block)

const cutMarkdown = (
  markdown: string,
  cols: number,
  codeCols: number,
  budget: { left: number; cut: boolean },
): string | null => {
  const blocks = parseBlocks(markdown)

  if (blocks.length === 0) return null

  const kept: Block[] = []

  for (let at = 0; at < blocks.length; at++) {
    const block = blocks[at]!
    const hasMore = at + 1 < blocks.length

    if (budget.left <= 0) {
      budget.cut = true
      break
    }

    if (block.kind === "rule") {
      kept.push(block)
      budget.left = Math.max(0, budget.left - 1)
      continue
    }

    if (block.kind === "heading" || isBoldHeading(block)) {
      const lineCount = Math.max(1, wrapLineEnds(block.text, cols).length)

      if ((budget.left < 3 && hasMore) || lineCount >= budget.left) {
        budget.cut = true
        budget.left = 0
        break
      }

      kept.push(block)
      budget.left -= lineCount
      continue
    }

    if (block.kind === "bullet") {
      const sliced = sliceWrapped(block.text, Math.max(MIN_COLS, cols - 3), budget.left)
      const take = Math.min(Math.max(1, sliced.lines), budget.left)

      if (sliced.lines > budget.left) budget.cut = true

      kept.push({ ...block, text: sliced.text })
      budget.left -= take
      continue
    }

    if (block.kind === "para") {
      const sliced = sliceWrapped(block.text, cols, budget.left)
      const take = Math.min(Math.max(1, sliced.lines), budget.left)

      if (sliced.lines > budget.left) budget.cut = true

      kept.push({ kind: "para", text: sliced.text })
      budget.left -= take
      continue
    }

    const keptCode: string[] = []
    let needed = 0

    for (const codeLine of block.lines) {
      needed += Math.max(1, Math.ceil(Math.max(1, visibleCols(codeLine)) / Math.max(MIN_COLS, codeCols)))
    }

    if (needed <= budget.left) {
      kept.push(block)
      budget.left -= Math.max(1, needed)
    } else if (budget.left === MAX_LINES) {
      for (const codeLine of block.lines) {
        const span = Math.max(1, Math.ceil(Math.max(1, visibleCols(codeLine)) / Math.max(MIN_COLS, codeCols)))

        if (span > budget.left) {
          budget.cut = true
          budget.left = 0
          break
        }

        keptCode.push(codeLine)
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
    while (kept.length > 0 && isTrailingDanglingBlock(kept.at(-1)!)) kept.pop()
  }

  if (kept.length === 0) return null

  return budget.cut ? kept.map(renderBlock).join("\n\n") : markdown
}

const hasVisibleContent = (node: Drawn): boolean => {
  if (node.kind === "text") return node.text.trim() !== ""

  if (node.kind === "divider") return false

  if (node.kind === "card") return hasVisibleContent(node.child)

  if (node.kind === "column" || node.kind === "row") return node.children.some(hasVisibleContent)

  return true
}

const popTrailingDangling = (nodes: Drawn[]): void => {
  while (nodes.length > 0) {
    const last = nodes.at(-1)!

    if (last.kind === "divider") {
      nodes.pop()
      continue
    }

    if (last.kind === "text" && last.text.trim() === "") {
      nodes.pop()
      continue
    }

    break
  }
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
        continue
      }

      if (node.kind === "card") {
        const inner = visit([node.child])

        if (inner.length > 0) out.push({ ...node, child: inner[0]! })

        continue
      }

      if (node.kind === "column" || node.kind === "row") {
        const inner = visit(node.children)

        if (inner.length > 0) out.push({ ...node, children: inner })

        continue
      }

      if (node.kind === "text") {
        if (node.caption) {
          const sliced = sliceWrapped(node.text, cols + 6, budget.left)
          const take = Math.min(Math.max(1, sliced.lines), budget.left)

          if (sliced.lines > budget.left) budget.cut = true

          if (sliced.text !== "") {
            out.push({ ...node, text: sliced.text })
            budget.left -= take
          }

          continue
        }

        const cutText = cutMarkdown(node.text, cols, codeCols, budget)

        if (cutText !== null) out.push({ ...node, text: cutText })

        continue
      }

      out.push(node)
    }

    return out
  }

  const kept = visit(nodes)

  if (budget.cut) popTrailingDangling(kept)

  return { kept: budget.cut ? kept : nodes, isCut: budget.cut }
}
