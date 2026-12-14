import { Layer } from "effect"
import { SecureRandom } from "effect/crypto"

export const fakeRandom = Layer.sync(SecureRandom.SecureRandom, () => {
  let draw = 0

  return SecureRandom.make((size) => {
    const bytes = new Uint8Array(size)
    let value = ++draw

    for (let i = 0; i < size && value > 0; i++) {
      bytes[i] = value % 62
      value = Math.floor(value / 62)
    }

    return bytes
  })
})
