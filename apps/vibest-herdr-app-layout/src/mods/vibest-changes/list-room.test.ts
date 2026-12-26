import { expect, it } from "vitest"

import { ListFold, listRoom } from "./list-room.ts"

it("gives way with the file list before the diff, then asks for it to fold", () => {
  expect(listRoom(600)).toEqual({ size: 211, max: 360, tight: false })
  expect(listRoom(430)).toEqual({ size: 190, max: 190, tight: false })
  expect(listRoom(360)).toEqual({ size: 176, max: 176, tight: true })
})

it("folds the list only while the panel is narrow and keeps the person's choice", () => {
  const fold = new ListFold()
  let kept = true

  const at = (width: number) => {
    fold.resize(width)

    return fold.shown(kept)
  }

  const press = (shown: boolean) => fold.show(shown, (next) => (kept = next))

  expect([600, 430, 360, 600].map(at)).toEqual([true, true, false, true])
  expect(at(360)).toBe(false)
  press(true)
  expect(fold.shown(kept)).toBe(true)
  expect([600, 360].map(at)).toEqual([true, false])
  at(600)
  press(false)
  expect([360, 600].map(at)).toEqual([false, false])
})
