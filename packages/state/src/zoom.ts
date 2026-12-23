export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Zoomed {
  readonly zoom: number
  readonly x: number
  readonly y: number
}

export const FIT: Zoomed = { zoom: 1, x: 0, y: 0 }

const MAX_ZOOM = 10

const within = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, value))

export interface Canvas {
  readonly box: Size
  readonly fitted: Size
}

export const fitIn = (box: Size, natural: Size): Canvas => {
  if (natural.width === 0 || natural.height === 0) return { box, fitted: box }

  const scale = Math.min(box.width / natural.width, box.height / natural.height)

  return { box, fitted: { width: natural.width * scale, height: natural.height * scale } }
}

const overflow = (fitted: number, zoom: number, visible: number): number => Math.max(0, (fitted * zoom - visible) / 2)

export const panTo = (view: Zoomed, x: number, y: number, { box, fitted }: Canvas): Zoomed => ({
  zoom: view.zoom,
  x: within(x, overflow(fitted.width, view.zoom, box.width)),
  y: within(y, overflow(fitted.height, view.zoom, box.height)),
})

export const zoomBy = (view: Zoomed, factor: number, canvas: Canvas, at?: Point): Zoomed => {
  const { box } = canvas
  const zoom = Math.max(1, Math.min(MAX_ZOOM, view.zoom * factor))
  const px = at ? at.x - box.width / 2 : 0
  const py = at ? at.y - box.height / 2 : 0
  const grown = zoom / view.zoom

  return panTo({ ...view, zoom }, px - (px - view.x) * grown, py - (py - view.y) * grown, canvas)
}
