import { expect, it } from "vitest"

import { FIT, panTo, zoomBy } from "./zoom.ts"

const box = { width: 800, height: 600 }

it("keeps the point under the pointer still while zooming", () => {
  const at = { x: 600, y: 200 }
  const view = zoomBy(FIT, 2, box, at)
  const next = zoomBy(view, 1.5, box, at)

  const under = ({ zoom, x }: typeof view) => (at.x - box.width / 2 - x) / zoom

  expect(view.zoom).toBe(2)
  expect(under(next)).toBeCloseTo(under(view))
})

it("never zooms out past the fitted image, and returns it to the middle", () => {
  const moved = panTo(zoomBy(FIT, 4, box), 500, -500, box)

  expect(zoomBy(moved, 0.01, box)).toEqual({ zoom: 1, x: 0, y: expect.closeTo(0) })
  expect(zoomBy(FIT, 1000, box).zoom).toBe(10)
})

it("stops panning at the image's edge", () => {
  const view = panTo(zoomBy(FIT, 2, box), 9999, -9999, box)

  expect(view).toEqual({ zoom: 2, x: 400, y: -300 })
})
