const LIST_W = 211
export const LIST_MIN_W = 176
const LIST_MAX_W = 420
const DIFF_MIN_W = 240

export const listRoom = (width: number) => {
  const max = width === 0 ? LIST_MAX_W : Math.max(LIST_MIN_W, Math.min(LIST_MAX_W, width - DIFF_MIN_W))

  return { size: Math.min(LIST_W, max), max, tight: width !== 0 && width < LIST_MIN_W + DIFF_MIN_W }
}

export class ListFold {
  width = 0
  private opened = false

  resize(width: number): void {
    this.width = width

    if (!listRoom(width).tight) this.opened = false
  }

  shown(kept: boolean): boolean {
    return listRoom(this.width).tight ? this.opened : kept
  }

  show(shown: boolean, keep: (shown: boolean) => void): void {
    if (listRoom(this.width).tight) this.opened = shown
    else keep(shown)
  }
}
