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
  | { readonly kind: "bullet"; readonly raw: string; readonly text: string }
  | { readonly kind: "code"; readonly raw: string; readonly lines: readonly string[] }
  | { readonly kind: "rule"; readonly raw: string }
  | { readonly kind: "para"; readonly raw: string; readonly text: string }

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

const visibleCols = (text: string): number => {
  const plain = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")

  let width = 0

  for (const ch of plain) {
    const cp = ch.codePointAt(0)

    width += cp !== undefined && isWideCodePoint(cp) ? 2 : 1
  }

  return width
}

const estimateLines = (text: string, cols: number): number =>
  Math.max(1, Math.ceil(visibleCols(text) / Math.max(MIN_COLS, cols)))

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
    const line = rawLines[i]!
    const trimmed = line.trim()

    if (trimmed === "") {
      i++
      continue
    }

    const fence = FENCE_RE.exec(trimmed)

    if (fence) {
      const marker = fence[1]!
      const start = i
      const lines: string[] = []

      for (i++; i < rawLines.length && !rawLines[i]!.trim().startsWith(marker); i++) lines.push(rawLines[i]!)

      const end = i < rawLines.length ? i++ : i - 1

      blocks.push({ kind: "code", raw: rawLines.slice(start, end + 1).join("\n"), lines })
      continue
    }

    if (RULE_RE.test(trimmed)) {
      blocks.push({ kind: "rule", raw: line })
      i++
      continue
    }

    const heading = HEADING_RE.exec(trimmed)

    if (heading) {
      blocks.push({ kind: "heading", raw: line, text: heading[2]!.trim() })
      i++
      continue
    }

    const bullet = BULLET_RE.exec(trimmed)

    if (bullet) {
      blocks.push({ kind: "bullet", raw: line, text: bullet[2]!.trim() })
      i++
      continue
    }

    const start = i
    const paraLines = [trimmed]

    for (i++; i < rawLines.length && !isSpecialLine(rawLines[i]!.trim()); i++) paraLines.push(rawLines[i]!.trim())

    blocks.push({ kind: "para", raw: rawLines.slice(start, i).join("\n"), text: paraLines.join(" ") })
  }

  return blocks
}

const blockLines = (block: Block, cols: number, codeCols: number): number => {
  switch (block.kind) {
    case "rule":
      return 1

    case "heading":
    case "para":
      return estimateLines(block.text, cols)

    case "bullet":
      return estimateLines(block.text, Math.max(MIN_COLS, cols - 3))

    case "code": {
      const width = Math.max(MIN_COLS, codeCols)

      return Math.max(
        1,
        block.lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(Math.max(1, visibleCols(line)) / width)), 0),
      )
    }
  }
}

const isBoldHeading = (text: string): boolean => /^\*\*[^*\n]+\*\*$/.test(text.trim())

const isDangling = (block: Block): boolean =>
  block.kind === "heading" || block.kind === "rule" || (block.kind === "para" && isBoldHeading(block.text))

interface Budget {
  used: number
  keptAny: boolean
  cut: boolean
}

const cutMarkdown = (markdown: string, cols: number, codeCols: number, budget: Budget): string | null => {
  const blocks = parseBlocks(markdown)

  if (blocks.length === 0) return null

  const kept: Block[] = []
  const startedEmpty = !budget.keptAny

  for (const block of blocks) {
    const lines = blockLines(block, cols, codeCols)

    if (!budget.keptAny) {
      kept.push(block)
      budget.used += lines
      budget.keptAny = true
      continue
    }

    if (budget.cut || budget.used + lines > MAX_LINES) {
      budget.cut = true
      break
    }

    kept.push(block)
    budget.used += lines
  }

  if (budget.cut) {
    const minKept = startedEmpty ? 1 : 0

    while (kept.length > minKept && isDangling(kept.at(-1)!)) kept.pop()
  }

  if (kept.length === 0) return null

  return kept.length === blocks.length ? markdown : kept.map((block) => block.raw).join("\n\n")
}

export const cutLeadingWords = (nodes: readonly Drawn[], widthPx: number): CutWords => {
  if (nodes.length === 0) return { kept: [], isCut: false }

  const width = Math.max(160, widthPx)
  const cols = Math.max(MIN_COLS, Math.floor(width / CHAR_WIDTH_PX))
  const codeCols = Math.max(MIN_COLS, Math.floor((width - 24) / CODE_CHAR_WIDTH_PX))
  const budget: Budget = { used: 0, keptAny: false, cut: false }

  const visit = (list: readonly Drawn[]): Drawn[] => {
    const out: Drawn[] = []

    for (const node of list) {
      if (budget.cut) break

      if (node.kind === "divider") {
        if (!budget.keptAny || budget.used + 1 <= MAX_LINES) {
          out.push(node)
          budget.used += 1
        } else {
          budget.cut = true
        }
      } else if (node.kind === "card") {
        const inner = visit([node.child])

        if (inner.length > 0) out.push({ ...node, child: inner[0]! })
      } else if (node.kind === "column" || node.kind === "row") {
        const inner = visit(node.children)

        if (inner.length > 0) out.push({ ...node, children: inner })
      } else if (node.kind === "text") {
        if (node.text.trim() === "") continue

        if (node.caption) {
          const lines = estimateLines(node.text, cols + 6)

          if (!budget.keptAny || budget.used + lines <= MAX_LINES) {
            out.push(node)
            budget.used += lines
            budget.keptAny = true
          } else {
            budget.cut = true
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
    while (kept.length > 1) {
      const last = kept.at(-1)!

      if (last.kind === "divider" || (last.kind === "text" && last.text.trim() === "")) kept.pop()
      else break
    }
  }

  return { kept: budget.cut ? kept : nodes, isCut: budget.cut }
}
