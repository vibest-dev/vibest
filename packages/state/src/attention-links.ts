import { isImageFile } from "./file-meta.ts"
import { githubPull } from "./github-pull.ts"
import { fileName } from "./panel-file.ts"

export type AttentionLinkKind = "page" | "picture" | "document" | "pull" | "issue" | "web"

export interface AttentionLink {
  readonly kind: AttentionLinkKind
  readonly target: string
  readonly name: string
  readonly repository?: string
  readonly number?: number
}

const PAGE_EXTS = new Set(["html", "htm"])

const hasUrlScheme = (href: string): boolean => {
  const colon = href.indexOf(":")

  if (colon <= 1) return false

  const head = href.slice(0, colon)
  const rest = href.slice(colon + 1)

  return /^[a-zA-Z][a-zA-Z0-9+.-]+$/.test(head) && !/^\d/.test(rest)
}

const decodePercent = (value: string): string => {
  if (!value.includes("%")) return value

  return value.replace(/(?:%[0-9a-fA-F]{2})+/g, (chunk) => {
    try {
      return decodeURIComponent(chunk)
    } catch {
      return chunk
    }
  })
}

const stripDotSlash = (path: string): string => path.replace(/^(?:\.\/)+/, "")

const isLineAnchor = (fragment: string): boolean => /^L[1-9]\d*(?:-L?[1-9]\d*)?$/.test(fragment)

const stripColonLines = (path: string): string => {
  const match = /:([1-9]\d*(?:-[1-9]\d*)?)(?::([1-9]\d*))?$/.exec(path)

  return match ? path.slice(0, match.index) : path
}

const parseIssueRef = (value: string, allowBareNumber: boolean): AttentionLink | null => {
  const numbered = allowBareNumber ? /^(?:i-)?([1-9]\d*)$/i.exec(value) : /^i-([1-9]\d*)$/i.exec(value)

  if (numbered) {
    const number = Number(numbered[1]!)
    const name = `I-${number}`

    return { kind: "issue", target: name, name, number }
  }

  if (/^iss_[a-zA-Z0-9_-]+$/.test(value)) {
    return { kind: "issue", target: value, name: value }
  }

  return null
}

const stripFilePrefix = (href: string): string | null => {
  if (/^file:/i.test(href)) {
    const rest = href.slice(5)

    if (rest.startsWith("//")) {
      const afterHost = rest.slice(2)
      const slash = afterHost.indexOf("/")

      return slash >= 0 ? afterHost.slice(slash) : null
    }

    return rest
  }

  if (/^doc:/i.test(href)) return href.slice(4)

  return href
}

const extensionOf = (name: string): string => {
  const lower = name.toLowerCase()
  const dot = lower.lastIndexOf(".")

  return dot > 0 ? lower.slice(dot + 1) : ""
}

export const attentionLink = (href: string): AttentionLink | null => {
  const raw = href.trim()

  if (raw === "" || raw.startsWith("#")) return null

  const pull = githubPull(raw)

  if (pull !== null) {
    const number = Number(pull.number)

    return {
      kind: "pull",
      target: raw,
      name: `#${number}`,
      repository: pull.repository,
      number,
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    const afterScheme = raw.replace(/^https?:\/\//i, "")
    const display = (afterScheme.split(/[?#]/, 1)[0] ?? "").replace(/\/+$/, "")
    const host = display.split("/", 1)[0] ?? ""

    if (host === "" || /\s/.test(host)) return null

    return { kind: "web", target: raw, name: display }
  }

  if (/^issue:/i.test(raw)) return parseIssueRef(raw.slice(6), true)

  const bareIssue = parseIssueRef(raw, false)

  if (bareIssue !== null) return bareIssue

  const filePart = stripFilePrefix(raw)

  if (filePart === null) return null

  if (filePart === raw && hasUrlScheme(raw)) return null

  const hash = filePart.indexOf("#")
  const rawPath = hash >= 0 ? filePart.slice(0, hash) : filePart
  const fragment = hash >= 0 ? filePart.slice(hash + 1) : null
  const decoded = stripDotSlash(decodePercent(rawPath))

  let bare: string
  let target: string

  if (fragment !== null && isLineAnchor(fragment)) {
    bare = decoded
    target = decoded === "" ? "" : `${decoded}#${fragment}`
  } else if (fragment !== null) {
    bare = decoded
    target = decoded
  } else {
    bare = stripColonLines(decoded)
    target = decoded
  }

  if (bare === "" || bare === "/") return null

  const name = fileName(bare)
  const kind: AttentionLinkKind = PAGE_EXTS.has(extensionOf(name)) ? "page" : isImageFile(bare) ? "picture" : "document"

  return { kind, target, name }
}

export const attentionLinkKey = (link: AttentionLink): string => {
  if (link.kind === "pull" && link.repository !== undefined && link.number !== undefined) {
    return `pull:${link.repository}#${link.number}`
  }

  return `${link.kind}:${link.target}`
}

export const sameAttentionLink = (a: AttentionLink, b: AttentionLink): boolean =>
  attentionLinkKey(a) === attentionLinkKey(b)

const fenceOpen = (line: string): { readonly ch: string; readonly len: number } | null => {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)

  if (!match) return null

  const ch = match[1]![0]!
  const info = match[2] ?? ""

  if (ch === "`" && info.includes("`")) return null

  return { ch, len: match[1]!.length }
}

const isFenceClose = (line: string, ch: string, len: number): boolean => {
  const trimmed = line.replace(/^ {0,3}/, "")
  let count = 0

  while (count < trimmed.length && trimmed[count] === ch) count++

  return count >= len && /^[ \t]*$/.test(trimmed.slice(count))
}

const skipCodeSpan = (text: string, start: number): number => {
  let ticks = 0

  while (start + ticks < text.length && text[start + ticks] === "`") ticks++

  let i = start + ticks

  while (i < text.length) {
    if (text[i] === "`") {
      let run = 0

      while (i + run < text.length && text[i + run] === "`") run++

      if (run === ticks) return i + run

      i += run
    } else {
      i++
    }
  }

  return start + ticks
}

const matchBrackets = (text: string, open: number): number => {
  let depth = 0

  for (let i = open; i < text.length; i++) {
    const ch = text[i]

    if (ch === "\\" && i + 1 < text.length) {
      i++
      continue
    }

    if (ch === "`") {
      i = skipCodeSpan(text, i) - 1
      continue
    }

    if (ch === "[") depth++
    else if (ch === "]") {
      depth--

      if (depth === 0) return i
    }
  }

  return -1
}

const parseDestination = (text: string, openParen: number): { readonly dest: string; readonly end: number } | null => {
  let i = openParen + 1

  while (i < text.length && /[ \t\r\n]/.test(text[i]!)) i++

  if (i >= text.length) return null

  if (text[i] === "<") {
    const start = i + 1
    let end = start

    while (end < text.length && text[end] !== ">" && text[end] !== "\n") {
      if (text[end] === "\\" && end + 1 < text.length) end += 2
      else end++
    }

    if (text[end] !== ">") return null

    const close = text.indexOf(")", end + 1)

    return close >= 0 ? { dest: text.slice(start, end), end: close } : null
  }

  const start = i
  let parens = 0

  while (i < text.length) {
    const ch = text[i]

    if (ch === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }

    if (ch === "(") {
      parens++
      i++
    } else if (ch === ")") {
      if (parens === 0) return { dest: text.slice(start, i), end: i }

      parens--
      i++
    } else if (/[ \t\r\n]/.test(ch!)) {
      const dest = text.slice(start, i)

      while (i < text.length && text[i] !== ")") {
        if (text[i] === "\\" && i + 1 < text.length) i += 2
        else i++
      }

      return i < text.length ? { dest, end: i } : null
    } else {
      i++
    }
  }

  return null
}

const scanMarkdownLinks = (source: string, onUrl: (url: string) => void): void => {
  const lines = source.split(/\r?\n/)
  const visible: string[] = []
  let fence: { readonly ch: string; readonly len: number } | null = null

  for (const line of lines) {
    if (fence !== null) {
      if (isFenceClose(line, fence.ch, fence.len)) fence = null

      continue
    }

    const opened = fenceOpen(line)

    if (opened !== null) {
      fence = opened
      continue
    }

    visible.push(line)
  }

  const text = visible.join("\n")

  for (let i = 0; i < text.length;) {
    const ch = text[i]

    if (ch === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }

    if (ch === "`") {
      i = skipCodeSpan(text, i)
      continue
    }

    if (ch === "<") {
      const close = text.indexOf(">", i + 1)

      if (close > i + 1) {
        const inside = text.slice(i + 1, close)

        if (/^https?:\/\/[^\s<>]+$/i.test(inside)) {
          onUrl(inside)
          i = close + 1
          continue
        }
      }
    }

    if (ch === "!" && text[i + 1] === "[") {
      const close = matchBrackets(text, i + 1)

      if (close > 0 && text[close + 1] === "(") {
        const parsed = parseDestination(text, close + 1)

        if (parsed !== null) {
          i = parsed.end + 1
          continue
        }
      }
    }

    if (ch === "[") {
      const close = matchBrackets(text, i)

      if (close > 0 && text[close + 1] === "(") {
        const parsed = parseDestination(text, close + 1)

        if (parsed !== null) {
          onUrl(parsed.dest)
          i = parsed.end + 1
          continue
        }
      }
    }

    i++
  }
}

export const attentionLinks = (texts: readonly string[]): AttentionLink[] => {
  const out: AttentionLink[] = []
  const seen = new Set<string>()

  const push = (url: string): void => {
    const link = attentionLink(url)

    if (link === null) return

    const key = attentionLinkKey(link)

    if (seen.has(key)) return

    seen.add(key)
    out.push(link)
  }

  for (const text of texts) scanMarkdownLinks(text, push)

  return out
}

const OPEN_BOUNDARY = /[\s(["'—–-]/
const CLOSE_BOUNDARY = /[\s.,!?;:)\]"'—–-]/

const closingDelimiter = (text: string, start: number, marker: string): number => {
  const after = start + marker.length

  if (after >= text.length || /\s/.test(text[after]!)) return -1

  let i = after

  while (i < text.length) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }

    if (text[i] === "`") {
      i = skipCodeSpan(text, i)
      continue
    }

    const end = i + marker.length

    if (
      text.startsWith(marker, i) &&
      i > after &&
      !/\s/.test(text[i - 1]!) &&
      text[i - 1] !== "/" &&
      (end >= text.length || CLOSE_BOUNDARY.test(text[end]!))
    )
      return i

    i++
  }

  return -1
}

export const plainLinks = (text: string): string => {
  let out = ""

  for (let i = 0; i < text.length;) {
    const ch = text[i]!

    if (ch === "\\" && i + 1 < text.length) {
      out += text.slice(i, i + 2)
      i += 2
      continue
    }

    if (ch === "`") {
      const end = skipCodeSpan(text, i)

      out += text.slice(i, end)
      i = end
      continue
    }

    if (ch === "[" && (i === 0 || text[i - 1] !== "!")) {
      const close = matchBrackets(text, i)

      if (close > i && text[close + 1] === "(") {
        const parsed = parseDestination(text, close + 1)

        if (parsed !== null) {
          out += plainLinks(text.slice(i + 1, close))
          i = parsed.end + 1
          continue
        }
      }
    }

    out += ch
    i++
  }

  return out.replace(/\s+/g, " ").trim()
}

const stripInlineMarkdown = (text: string): string => {
  let out = ""

  for (let i = 0; i < text.length;) {
    const ch = text[i]!

    if (ch === "\\" && i + 1 < text.length) {
      out += text[i + 1]!
      i += 2
      continue
    }

    if (ch === "`") {
      let ticks = 0

      while (i + ticks < text.length && text[i + ticks] === "`") ticks++

      const end = skipCodeSpan(text, i)

      if (end > i + ticks) {
        out += text.slice(i + ticks, end - ticks)
        i = end
      } else {
        out += text.slice(i, i + ticks)
        i += ticks
      }

      continue
    }

    if ((ch === "!" && text[i + 1] === "[") || ch === "[") {
      const open = ch === "!" ? i + 1 : i
      const close = matchBrackets(text, open)

      if (close > open && text[close + 1] === "(") {
        const parsed = parseDestination(text, close + 1)

        if (parsed !== null) {
          out += stripInlineMarkdown(text.slice(open + 1, close))
          i = parsed.end + 1
          continue
        }
      }
    }

    if (ch === "*" || ch === "_" || ch === "~") {
      const atOpen = i === 0 || OPEN_BOUNDARY.test(text[i - 1]!)
      const double = text[i + 1] === ch
      const marker = ch === "~" ? (double ? "~~" : null) : double ? ch + ch : ch

      if (marker !== null && atOpen) {
        const end = closingDelimiter(text, i, marker)

        if (end >= 0) {
          out += stripInlineMarkdown(text.slice(i + marker.length, end))
          i = end + marker.length
          continue
        }
      }
    }

    out += ch
    i++
  }

  return out
}

export const plainPreview = (markdown: string, maxChars = 200): string => {
  const lines = markdown.split(/\r?\n/)
  const parts: string[] = []
  let fence: { readonly ch: string; readonly len: number } | null = null

  for (const line of lines) {
    if (fence !== null) {
      if (isFenceClose(line, fence.ch, fence.len)) {
        fence = null
        continue
      }

      parts.push(line)
      continue
    }

    const opened = fenceOpen(line)

    if (opened !== null) {
      fence = opened
      continue
    }

    const cleaned = line
      .replace(/^ {0,3}(?:>\s*)+/, "")
      .replace(/^ {0,3}#{1,6}\s+/, "")
      .replace(/^ {0,3}(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")

    parts.push(stripInlineMarkdown(cleaned))
  }

  const normalized = parts.join(" ").replace(/\s+/g, " ").trim()

  if (normalized.length <= maxChars) return normalized

  return Array.from(normalized).slice(0, maxChars).join("")
}
