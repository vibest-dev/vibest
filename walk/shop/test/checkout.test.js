import assert from "node:assert/strict"
import { test } from "node:test"

import { checkout } from "../src/checkout.js"

const cart = [{ id: "snake-plant", count: 1 }]
const send = async (url) => ({ json: async () => (url.endsWith("/session") ? { token: "t" } : { paid: true }) })

test("pays for what is in stock", async () =>
  assert.deepEqual(await checkout(cart, { ask: async () => true, send }), { ok: true, payment: { paid: true } }))

test("takes no money for a sold out plant", async () =>
  assert.deepEqual(await checkout(cart, { ask: async () => false, send }), { ok: false, missing: ["snake-plant"] }))
