export const encodeHeaderValue = (value: string) => String.fromCharCode(...new TextEncoder().encode(value))

export const decodeHeaderValue = (value: string) =>
  new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(value, (char) => char.charCodeAt(0)))
