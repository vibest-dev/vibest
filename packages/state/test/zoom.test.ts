import { expect, it } from "vitest"

import { FIT, fitIn, panTo, zoomBy } from "../src/zoom.ts"

const box = { width: 800, height: 600 }
const canvas = fitIn(box, { width: 1600, height: 1200 })

it("keeps the point under the pointer still while zooming", () => {
  const at = { x: 600, y: 200 }
  const view = zoomBy(FIT, 2, canvas, at)
  const next = zoomBy(view, 1.5, canvas, at)

  const under = ({ zoom, x }: typeof view) => (at.x - box.width / 2 - x) / zoom

  expect(view.zoom).toBe(2)
  expect(under(next)).toBeCloseTo(under(view))
})

it("never zooms out past the fitted image, and returns it to the middle", () => {
  const moved = panTo(zoomBy(FIT, 4, canvas), 500, -500, canvas)

  expect(zoomBy(moved, 0.01, canvas)).toEqual({ zoom: 1, x: 0, y: expect.closeTo(0) })
  expect(zoomBy(FIT, 1000, canvas).zoom).toBe(10)
})

it("stops panning at the image's edge", () => {
  const view = panTo(zoomBy(FIT, 2, canvas), 9999, -9999, canvas)

  expect(view).toEqual({ zoom: 2, x: 400, y: -300 })
})

it("moves a tall image sideways only once it is wider than the window", () => {
  const tall = fitIn(box, { width: 1200, height: 2400 })

  expect(tall.fitted).toEqual({ width: 300, height: 600 })
  expect(panTo(zoomBy(FIT, 2, tall), 9999, 9999, tall)).toEqual({ zoom: 2, x: 0, y: 300 })
  expect(panTo(zoomBy(FIT, 4, tall), 9999, 9999, tall)).toEqual({ zoom: 4, x: 200, y: 900 })
})
