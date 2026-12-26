export const listeners = <Given extends readonly unknown[]>() => {
  const all = new Set<(...given: Given) => void>()

  return {
    on: (listener: (...given: Given) => void): (() => void) => {
      all.add(listener)

      return () => all.delete(listener)
    },
    tell: (...given: Given): void => {
      for (const listener of all) listener(...given)
    },
  }
}
