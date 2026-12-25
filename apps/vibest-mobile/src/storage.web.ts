const keyOf = (name: string) => `vibest.${name}`

export const readStored = (name: string): string | null => globalThis.localStorage?.getItem(keyOf(name)) ?? null

export const writeStored = (name: string, text: string): void => {
  globalThis.localStorage?.setItem(keyOf(name), text)
}
