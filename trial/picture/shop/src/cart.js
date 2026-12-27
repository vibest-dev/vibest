import { plant } from "./catalog.js"
import { inStock } from "./stock.js"

export const total = (cart) => cart.reduce((sum, line) => sum + plant(line.id).cents * line.count, 0)

export const checkCart = async (cart, ask = inStock) => {
  const missing = []

  for (const line of cart) {
    if (!(await ask(line.id))) missing.push(line.id)
  }

  return missing
}
