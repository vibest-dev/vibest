import type { ListTab, PanelFile } from "@vibest/state/panel-file"

export const NARROW_LIST = 720
export const LIST_MIN = 176
export const LIST_MAX = 420
export const LIST_DEFAULT = 320
export const LIBRARY_SIDE = 280
export const CONTENT_MIN = 216
export const WIDE_LIST_ROWS = 380
export const DOUBLE_SLOP = 4
export const DOUBLE_MS = 500

export interface Point2 {
  readonly x: number
  readonly y: number
}

interface Opened {
  readonly tab: ListTab
  readonly file: PanelFile
  readonly point: Point2
  readonly at: number
}

export class RecentListOpen {
  private press: { readonly point: Point2; readonly at: number } | null = null
  private opened: Opened | null = null

  notePress(point: Point2, now = Date.now()): void {
    this.press = { point, at: now }
  }

  clearPress(): void {
    this.press = null
  }

  record(tab: ListTab, file: PanelFile, now = Date.now()): void {
    if (this.press === null || now - this.press.at > DOUBLE_MS) {
      this.opened = null

      return
    }

    this.opened = { tab, file, point: this.press.point, at: this.press.at }
  }

  take(tab: ListTab | null, point: Point2, now = Date.now()): PanelFile | null {
    const last = this.opened

    this.opened = null

    if (last === null || tab === null || last.tab !== tab) return null

    if (now - last.at > DOUBLE_MS) return null

    if (Math.abs(point.x - last.point.x) > DOUBLE_SLOP || Math.abs(point.y - last.point.y) > DOUBLE_SLOP) return null

    return last.file
  }

  clear(): void {
    this.opened = null
  }
}

export const isNarrowList = (room: number): boolean => room > 0 && room < NARROW_LIST

export const listBounds = (room: number, wanted: number) => {
  const max = room > 0 ? Math.max(LIST_MIN, Math.min(LIST_MAX, room - CONTENT_MIN)) : LIST_MAX
  const clamped = Math.max(LIST_MIN, Math.min(LIST_MAX, wanted))

  return { size: Math.min(clamped, max), min: LIST_MIN, max }
}
