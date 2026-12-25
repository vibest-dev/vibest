import { Text } from "@vibest/schema/text"

const MAX = 40

const words = new Intl.Segmenter(undefined, { granularity: "word" })

export const defaultSessionName = (prompt: string) => {
  const line = prompt.trim().split("\n")[0] ?? ""
  const end = words.segment(line).containing(MAX)?.index ?? line.length

  return line.slice(0, end).trimEnd() || Text.cut(line, MAX, "") || "task"
}
