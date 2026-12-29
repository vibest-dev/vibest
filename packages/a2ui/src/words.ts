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

const stripInlineMarkdown = (text: string): string =>
  text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")

const wrapLines = (text: string, cols: number): string[] => {
  const limit = Math.max(MIN_COLS, cols)
  const words = text.trim().split(/\s+/).filter(Boolean)

  if (words.length === 0) return []

  const lines: string[] = []
  let current = ""
  let currentLen = 0

  for (const word of words) {
    const visible = stripInlineMarkdown(word).length

    if (current === "") {
      current = word
      currentLen = visible
      continue
    }

    if (currentLen + 1 + visible <= limit) {
      current += ` ${word}`
      currentLen += 1 + visible
    } else {
      lines.push(current)
      current = word
      currentLen = visible
    }
  }

  if (current !== "") lines.push(current)

  return lines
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

const isTrailingDanglingBlock = (block: Block): boolean => block.kind === "heading" || block.kind === "rule"

const cutMarkdown = (
  markdown: string,
  cols: number,
  codeCols: number,
  budget: { left: number; cut: boolean },
): string | null => {
  const blocks = parseBlocks(markdown)

  if (blocks.length === 0) return null

  const kept: Block[] = []

  for (const block of blocks) {
    if (budget.left <= 0) {
      budget.cut = true
      break
    }

    if (block.kind === "rule") {
      kept.push(block)
      budget.left = Math.max(0, budget.left - 1)
      continue
    }

    if (block.kind === "heading") {
      const lines = wrapLines(block.text, cols)
      const take = Math.min(lines.length || 1, budget.left)

      if (lines.length > budget.left) budget.cut = true

      kept.push({ ...block, text: lines.slice(0, take).join(" ") })
      budget.left -= take
      continue
    }

    if (block.kind === "bullet") {
      const lines = wrapLines(block.text, Math.max(MIN_COLS, cols - 3))
      const take = Math.min(lines.length || 1, budget.left)

      if (lines.length > budget.left) budget.cut = true

      kept.push({ ...block, text: lines.slice(0, take).join(" ") })
      budget.left -= take
      continue
    }

    if (block.kind === "para") {
      const lines = wrapLines(block.text, cols)
      const take = Math.min(lines.length || 1, budget.left)

      if (lines.length > budget.left) budget.cut = true

      kept.push({ kind: "para", text: lines.slice(0, take).join(" ") })
      budget.left -= take
      continue
    }

    const keptCode: string[] = []

    for (const codeLine of block.lines) {
      const span = Math.max(1, Math.ceil(Math.max(1, codeLine.length) / Math.max(MIN_COLS, codeCols)))

      if (span > budget.left && keptCode.length > 0) {
        budget.cut = true
        budget.left = 0
        break
      }

      if (span > budget.left) {
        budget.cut = true
        budget.left = 0
        break
      }

      keptCode.push(codeLine)
      budget.left -= span
    }

    if (keptCode.length > 0) kept.push({ ...block, lines: keptCode })
  }

  if (budget.cut) {
    while (kept.length > 0 && isTrailingDanglingBlock(kept.at(-1)!)) kept.pop()
  }

  if (kept.length === 0) return null

  return budget.cut ? kept.map(renderBlock).join("\n\n") : markdown
}

const hasVisibleContent = (node: Drawn): boolean => {
  if (node.kind === "text") return node.text.trim() !== ""

  if (node.kind === "divider") return true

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
          const lines = wrapLines(node.text, cols + 6)
          const take = Math.min(lines.length || 1, budget.left)

          if (lines.length > budget.left) budget.cut = true

          if (take > 0) {
            out.push({ ...node, text: lines.slice(0, take).join(" ") })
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
