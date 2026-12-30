import { requireNativeModule, type SharedObject } from "expo"

export interface Path {
  readonly selected: boolean
  readonly relay: boolean
  readonly address: string
  readonly rttMs: number
}

export interface Line extends SharedObject {
  readonly read: () => Promise<Uint8Array>
  readonly write: (bytes: Uint8Array) => Promise<void>
  readonly closed: () => Promise<string>
  readonly close: () => void
  readonly paths: () => readonly Path[]
}

interface VibestIroh {
  readonly addListener: (event: "networkBack" | "networkLost", listener: () => void) => { readonly remove: () => void }
  readonly newKey: () => Uint8Array
  readonly dial: (
    key: Uint8Array,
    relays: readonly string[],
    peer: string,
    relay: string,
    addresses: readonly string[],
    protocol: string,
  ) => Promise<Line>
  readonly shut: () => Promise<void>
}

export const VibestIroh = requireNativeModule<VibestIroh>("VibestIroh")
