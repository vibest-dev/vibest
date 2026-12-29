export const NARROW_LIST = 720
export const LIST_MIN = 176
export const LIST_MAX = 420
export const LIST_DEFAULT = 320
export const LIBRARY_SIDE = 280
export const CONTENT_MIN = 216
export const WIDE_LIST_ROWS = 380

export const isNarrowList = (room: number): boolean => room > 0 && room < NARROW_LIST

export const listBounds = (room: number, wanted: number) => {
  const max = room > 0 ? Math.max(LIST_MIN, Math.min(LIST_MAX, room - CONTENT_MIN)) : LIST_MAX
  const clamped = Math.max(LIST_MIN, Math.min(LIST_MAX, wanted))

  return { size: Math.min(clamped, max), min: LIST_MIN, max }
}
