export * as Text from "./text.ts"

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff

export const cut = (text: string, units: number): string =>
  text.length <= units ? text : text.slice(0, isHighSurrogate(text.charCodeAt(units - 1)) ? units - 1 : units)
