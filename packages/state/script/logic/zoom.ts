import { type Canvas, FIT, fitIn, panTo, type Point, type Size, zoomBy, type Zoomed } from "../../src/zoom.ts"
import { answers } from "./case.ts"

const fit = answers("fitIn", (i: { box: Size; natural: Size }) => fitIn(i.box, i.natural))

const pan = answers("panTo", (i: { view: Zoomed; to: Point; canvas: Canvas }) =>
  panTo(i.view, i.to.x, i.to.y, i.canvas),
)

const by = answers("zoomBy", (i: { view: Zoomed; factor: number; canvas: Canvas; at: Point | null }) =>
  zoomBy(i.view, i.factor, i.canvas, i.at ?? undefined),
)

const box: Size = { width: 800, height: 600 }
const wide = fitIn(box, { width: 1600, height: 1200 })
const tall = fitIn(box, { width: 1200, height: 2400 })
const twice: Zoomed = { zoom: 2, x: 0, y: 0 }

export const zoom = () => [
  fit("an image fills the window without being cut", { box, natural: { width: 1200, height: 2400 } }),
  by("zooming with the buttons keeps the middle", { view: FIT, factor: 2, canvas: wide, at: null }),
  by("zooming with the wheel keeps the point under the pointer", {
    view: FIT,
    factor: 2,
    canvas: wide,
    at: { x: 600, y: 200 },
  }),
  by("it does not get smaller than the window", { view: twice, factor: 0.25, canvas: wide, at: null }),
  by("nor bigger than ten times", { view: twice, factor: 100, canvas: wide, at: null }),
  pan("the edge of the image stops at the edge of the window", {
    view: twice,
    to: { x: 9999, y: -9999 },
    canvas: wide,
  }),
  pan("an image that is not wider than the window does not move sideways", {
    view: twice,
    to: { x: 9999, y: 9999 },
    canvas: tall,
  }),
]
