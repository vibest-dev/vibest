export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export type Side = "top" | "bottom" | "left" | "right"

type Point = readonly [number, number]

const anchor = (box: Box, side: Side): Point => {
  const points: Record<Side, Point> = {
    top: [box.x + box.w / 2, box.y],
    bottom: [box.x + box.w / 2, box.y + box.h],
    left: [box.x, box.y + box.h / 2],
    right: [box.x + box.w, box.y + box.h / 2],
  }

  return points[side]
}

const pull = (side: Side, distance: number): Point => {
  const directions: Record<Side, Point> = {
    top: [0, -distance],
    bottom: [0, distance],
    left: [-distance, 0],
    right: [distance, 0],
  }

  return directions[side]
}

const facing = (a: Box, b: Box): readonly [Side, Side] => {
  if (b.y >= a.y + a.h) return ["bottom", "top"]

  if (b.y + b.h <= a.y) return ["top", "bottom"]

  if (b.x >= a.x + a.w) return ["right", "left"]

  return ["left", "right"]
}

export const curve = (a: Box, b: Box, sides: readonly [Side, Side] = facing(a, b)): string => {
  const [x1, y1] = anchor(a, sides[0])
  const [x2, y2] = anchor(b, sides[1])
  const distance = Math.max(30, Math.hypot(x2 - x1, y2 - y1) * 0.35)
  const [dx1, dy1] = pull(sides[0], distance)
  const [dx2, dy2] = pull(sides[1], distance)

  return `M${x1} ${y1} C${x1 + dx1} ${y1 + dy1} ${x2 + dx2} ${y2 + dy2} ${x2} ${y2}`
}
