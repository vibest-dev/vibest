export * as Identifier from "./identifier.ts"

export const SUFFIX_LENGTH = 14

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

export const suffixOf = (bytes: Uint8Array) =>
  Array.from(bytes.subarray(0, SUFFIX_LENGTH), (byte) => CHARS[byte % 62]).join("")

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
