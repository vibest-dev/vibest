import type { Element } from "gpui-kit"

export const LATE_MS = 200

const LATE_OPACITY = 0.5

export const untilTurned = (page: Element, isLate: boolean): Element =>
  page.when(isLate, (el) => el.opacity(LATE_OPACITY))
