export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export type Side = "top" | "bottom" | "left" | "right"

export interface Link {
  readonly from: string
  readonly to: string
  readonly sides: readonly [Side, Side]
  readonly pulse: "both" | "forward" | "back" | "none"
  readonly delay: number
}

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

export const curve = (a: Box, b: Box, sides: readonly [Side, Side]): string => {
  const [x1, y1] = anchor(a, sides[0])
  const [x2, y2] = anchor(b, sides[1])
  const distance = Math.max(40, Math.hypot(x2 - x1, y2 - y1) * 0.4)
  const [dx1, dy1] = pull(sides[0], distance)
  const [dx2, dy2] = pull(sides[1], distance)

  return `M${x1} ${y1} C${x1 + dx1} ${y1 + dy1} ${x2 + dx2} ${y2 + dy2} ${x2} ${y2}`
}
