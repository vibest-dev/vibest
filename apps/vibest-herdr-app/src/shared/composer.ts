import { Text } from "@vibest/schema/text"

const LONG_LINE = 80

export interface ComposerToken {
  readonly range: { readonly start: number; readonly end: number }
  readonly token: { readonly id: string; readonly text: string; readonly label?: string }
}

export interface ComposerContent {
  readonly text: string
  readonly tokens: readonly ComposerToken[]
}

const withTokens = (content: ComposerContent, shown: (token: ComposerToken["token"]) => string): string =>
  [...content.tokens]
    .sort((a, b) => b.range.start - a.range.start)
    .reduce(
      (text, each) => text.slice(0, each.range.start) + shown(each.token) + text.slice(each.range.end),
      content.text,
    )

export const shownText = (content: ComposerContent): string => withTokens(content, (token) => token.label ?? token.text)

export const sentText = (content: ComposerContent, carried: Readonly<Record<string, string>>): string =>
  withTokens(content, (token) => carried[token.id] ?? token.text)

export const composerTall = (text: string): boolean => text.includes("\n") || text.length > LONG_LINE

const quoteBlock = (quoted: string): string =>
  quoted
    .trim()
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n")

export const addQuote = (quotes: readonly string[], quoted: string): string[] => {
  const text = quoted.trim()

  return text === "" || quotes.includes(text) ? [...quotes] : [...quotes, text]
}

export const messageWithQuotes = (quotes: readonly string[], text: string): string =>
  [...quotes.map(quoteBlock), text.trim()].filter((part) => part !== "").join("\n\n")

export const composerEmpty = (typed: string, quotes: readonly string[]): boolean =>
  typed.trim() === "" && quotes.length === 0

const LABEL_LENGTH = 40

export interface InlineQuote {
  readonly text: string
  readonly label: string
}

export const inlineQuote = (selected: string): InlineQuote => {
  const flat = selected.replaceAll(/[\s\p{Cc}]+/gu, " ").trim()

  return {
    text: `"${flat}"`,
    label: Text.cut(flat, LABEL_LENGTH + 1),
  }
}

export interface TokenSpacing {
  readonly before: string
  readonly after: string
}

export const tokenSpacing = (text: string, start: number, end: number): TokenSpacing => ({
  before: start === 0 || /\s/.test(text.charAt(start - 1)) ? "" : " ",
  after: /\s/.test(text.charAt(end)) ? "" : " ",
})
