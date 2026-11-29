export * as Identifier from "./identifier.ts"

const SUFFIX_LENGTH = 14

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

declare const crypto: { readonly getRandomValues: (bytes: Uint8Array) => Uint8Array }

export const suffixOf = (bytes: Uint8Array) =>
  Array.from(bytes.subarray(0, SUFFIX_LENGTH), (byte) => CHARS[byte % 62]).join("")

export const randomSuffix = () => suffixOf(crypto.getRandomValues(new Uint8Array(SUFFIX_LENGTH)))

export const encode = (descending: boolean, timestamp: number, counter: number, suffix: string) => {
  const current = BigInt(timestamp) * 0x1000n + BigInt(counter)
  const value = descending ? ~current : current

  const time = Array.from({ length: 6 }, (_, index) =>
    Number((value >> BigInt(40 - 8 * index)) & 0xffn)
      .toString(16)
      .padStart(2, "0"),
  ).join("")

  return time + suffix
}

export const make = () => {
  let lastTimestamp = 0
  let counter = 0

  const create = (descending: boolean, timestamp = Date.now()) => {
    if (timestamp !== lastTimestamp) {
      lastTimestamp = timestamp
      counter = 0
    }

    counter++

    return encode(descending, timestamp, counter, randomSuffix())
  }

  return {
    create,
    ascending: (timestamp?: number) => create(false, timestamp),
    descending: (timestamp?: number) => create(true, timestamp),
  }
}
