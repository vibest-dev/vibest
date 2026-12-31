import { checkCart, total } from "./cart.js"
import { pay } from "./payment.js"

export const checkout = async (cart, { ask, send } = {}) => {
  const missing = await checkCart(cart, ask)

  if (missing.length > 0) return { ok: false, missing }

  return { ok: true, payment: await pay(total(cart), send) }
}
