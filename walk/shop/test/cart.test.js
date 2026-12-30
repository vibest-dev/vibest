import assert from "node:assert/strict"
import { test } from "node:test"

import { checkCart, total } from "../src/cart.js"

const cart = [
  { id: "boston-fern", count: 2 },
  { id: "peace-lily", count: 1 },
]

test("adds up the cart", () => assert.equal(total(cart), 5970))

test("names what is sold out", async () =>
  assert.deepEqual(await checkCart(cart, async (id) => id !== "peace-lily"), ["peace-lily"]))
