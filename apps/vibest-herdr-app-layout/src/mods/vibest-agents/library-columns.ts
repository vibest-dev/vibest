import { type LibraryEntry, modifiedDate } from "@vibest/state/library"
import { fileName } from "@vibest/state/panel-file"

export const SIZE_COLUMN = 76

const textWidth = (words: string, size: number): number =>
  [...words].reduce((width, letter) => width + (letter > "\u2e7f" ? size : size * 0.6), 0)

export const libraryColumns = (
  rows: readonly Pick<LibraryEntry, "path" | "modified">[],
  room: number,
  wantSize: boolean,
  { body, meta, fixed }: { readonly body: number; readonly meta: number; readonly fixed: number },
) => {
  const dates = rows.map((row) => textWidth(modifiedDate(row.modified), meta))
  const date = Math.ceil(Math.max(textWidth("Modified ↓", meta), ...dates))
  const names = rows.map((row) => (row.path.split("/").length - 1) * 16 + textWidth(fileName(row.path), body))
  const spare = room > 0 ? room - fixed - Math.max(0, ...names) : Number.POSITIVE_INFINITY

  return { date: spare >= date ? date : null, size: wantSize && spare >= SIZE_COLUMN + date }
}
