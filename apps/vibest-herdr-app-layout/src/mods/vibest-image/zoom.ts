import type { Point, Size } from "gpui-kit"

export interface Zoomed {
  readonly zoom: number
  readonly x: number
  readonly y: number
}

export const FIT: Zoomed = { zoom: 1, x: 0, y: 0 }

const MAX_ZOOM = 10

const within = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, value))

export const panTo = (view: Zoomed, x: number, y: number, box: Size): Zoomed => ({
  zoom: view.zoom,
  x: within(x, (box.width * (view.zoom - 1)) / 2),
  y: within(y, (box.height * (view.zoom - 1)) / 2),
})

export const zoomBy = (view: Zoomed, factor: number, box: Size, at?: Point): Zoomed => {
  const zoom = Math.max(1, Math.min(MAX_ZOOM, view.zoom * factor))
  const px = at ? at.x - box.width / 2 : 0
  const py = at ? at.y - box.height / 2 : 0
  const grown = zoom / view.zoom

  return panTo({ ...view, zoom }, px - (px - view.x) * grown, py - (py - view.y) * grown, box)
}
