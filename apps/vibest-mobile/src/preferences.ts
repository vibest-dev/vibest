import { Option, Schema } from "effect"
import { useSyncExternalStore } from "react"
import { Appearance } from "react-native"

import { readStored, writeStored } from "./storage"

const Preferences = Schema.Struct({
  appearance: Schema.Literals(["system", "light", "dark"]),
  harness: Schema.NullOr(Schema.String),
  place: Schema.NullOr(Schema.Struct({ environmentId: Schema.String, projectId: Schema.String })),
})

export type Preferences = typeof Preferences.Type

const NAME = "preferences"

const FRESH: Preferences = { appearance: "system", harness: null, place: null }

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Preferences))

class PreferenceStore {
  value: Preferences = Option.getOrElse(decode(readStored(NAME)), () => FRESH)
  readonly listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)

    return () => this.listeners.delete(listener)
  }

  read = (): Preferences => this.value

  change(next: Partial<Preferences>): void {
    this.value = { ...this.value, ...next }
    writeStored(NAME, JSON.stringify(this.value))

    for (const listener of this.listeners) listener()
  }
}

const store = new PreferenceStore()

export const usePreferences = (): Preferences => useSyncExternalStore(store.subscribe, store.read)

export const changePreferences = (next: Partial<Preferences>): void => store.change(next)

export const showAppearance = (appearance: Preferences["appearance"]): void =>
  Appearance.setColorScheme(appearance === "system" ? "auto" : appearance)

export const applyAppearance = (): void => {
  const { appearance } = store.read()

  if (appearance !== "system") showAppearance(appearance)
}
