import { expect, it } from "vitest"

import { listRoom } from "./list-room.ts"

it("gives way with the file list before the diff, then asks for it to fold", () => {
  expect(listRoom(600)).toEqual({ size: 211, max: 360, tight: false })
  expect(listRoom(430)).toEqual({ size: 190, max: 190, tight: false })
  expect(listRoom(360)).toEqual({ size: 176, max: 176, tight: true })
})
