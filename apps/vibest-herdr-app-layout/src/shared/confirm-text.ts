import { Text } from "@vibest/schema/text"

const TITLE_WIDTH = 46
const NAMES_SHOWN = 4
const LIST_WIDTH = 60

const WIDE: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x115f],
  [0x2e80, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
]

const width = (char: string): number => {
  const code = char.codePointAt(0) ?? 0

  return WIDE.some(([from, to]) => code >= from && code <= to) ? 2 : 1
}

const textWidth = (text: string): number => {
  let used = 0

  for (const char of text) used += width(char)

  return used
}

const fitting = (text: string, room: number): number => {
  let used = 0
  let units = 0

  for (const char of text) {
    used += width(char)

    if (used > room) return units

    units += char.length
  }

  return units
}

export const confirmTitle = (verb: string, name: string): string => {
  const room = TITLE_WIDTH - verb.length - 2
  const plain = name.replace(/\s+/g, " ").trim()
  const whole = fitting(plain, room) === plain.length

  return `${verb} ${whole ? plain : Text.cut(plain, fitting(plain, room - 1) + Text.MARK.length).replace(/[\s,，:：;；]+…$/u, Text.MARK)}?`
}

export const nameList = (names: readonly string[]): string => {
  const counts = new Map<string, number>()

  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)

  const entries = [...counts].map(([name, count]) => (count === 1 ? name : `${name} ×${count}`))

  for (let shown = Math.min(entries.length, NAMES_SHOWN); shown > 0; shown--) {
    const more = entries.length - shown
    const list = entries.slice(0, shown).join(", ") + (more > 0 ? ` and ${more} more` : "")

    if (textWidth(list) <= LIST_WIDTH) return list
  }

  return ""
}
