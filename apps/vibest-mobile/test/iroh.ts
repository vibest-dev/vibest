import type { Line } from "../modules/vibest-iroh/index.ts"

interface Asked {
  readonly protocol: string
  readonly peer: string
  readonly text: string
}

export const COMPUTER_THERE = {
  asked: new Array<Asked>(),
  answer: "",
  offline: false,
}

const listeners = new Map<string, Set<() => void>>()

export const hasNetworkListener = (event: "networkBack" | "networkLost"): boolean =>
  (listeners.get(event)?.size ?? 0) > 0

export const emitNetwork = (event: "networkBack" | "networkLost"): void => {
  for (const listener of listeners.get(event) ?? []) listener()
}

export const VibestIroh = {
  newKey: () => new Uint8Array(32),
  shut: async () => undefined,
  addListener: (event: "networkBack" | "networkLost", listener: () => void) => {
    const group = listeners.get(event) ?? new Set<() => void>()

    group.add(listener)
    listeners.set(event, group)

    return { remove: () => void group.delete(listener) }
  },
  dial: async (
    _key: Uint8Array,
    _relays: readonly string[],
    peer: string,
    _relay: string,
    _addresses: readonly string[],
    protocol: string,
  ): Promise<Pick<Line, "read" | "write" | "closed" | "close" | "paths">> => {
    if (COMPUTER_THERE.offline) throw new Error("timed out")
    const end = Promise.withResolvers<string>()
    const asked = Promise.withResolvers<void>()

    return {
      write: async (bytes) => {
        COMPUTER_THERE.asked.push({ protocol, peer, text: new TextDecoder().decode(bytes) })
        asked.resolve()

        if (COMPUTER_THERE.answer === "") end.resolve("closed by peer: the code is not valid (code 403)")
      },
      read: async () => {
        await asked.promise

        return new TextEncoder().encode(COMPUTER_THERE.answer)
      },
      closed: () => end.promise,
      close: () => end.resolve("closed"),
      paths: () => [],
    }
  },
}
