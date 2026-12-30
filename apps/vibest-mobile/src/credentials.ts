import { type Computer, signOut } from "@vibest/app-api/pairing"
import { DeviceLink } from "@vibest/schema/device-link"
import { Option, Schema } from "effect"
import * as SecureStore from "expo-secure-store"
import { Alert } from "react-native"

import { phone } from "./iroh.ts"

const LIST = "vibest.computers"

const keyOf = (id: string) => `vibest.computer.${id}`

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

const Ids = Schema.fromJsonString(Schema.Array(Schema.String))

const Saved = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    url: Schema.String,
    token: Schema.String,
    deviceId: Schema.String,
    peer: Schema.optionalKey(DeviceLink.Peer),
    signedOut: Schema.optionalKey(Schema.Boolean),
  }),
)

export interface ComputerStore {
  readonly demoOnly: boolean
  readonly read: () => Promise<readonly Computer[]>
  readonly add: (computer: Computer) => Promise<void>
  readonly signedOut: (id: string) => Promise<void>
  readonly remove: (id: string) => Promise<void>
}

const ids = async (): Promise<readonly string[]> =>
  Schema.decodeUnknownSync(Ids)((await SecureStore.getItemAsync(LIST)) ?? "[]")

const saved = async (id: string): Promise<readonly Computer[]> => {
  const text = await SecureStore.getItemAsync(keyOf(id))

  return text === null ? [] : Option.toArray(Schema.decodeUnknownOption(Saved)(text))
}

const leave = async (computer: Computer) => {
  if (!computer.url.startsWith("http") || (await signOut(computer, phone))) return
  Alert.alert(
    "Removed from this phone only",
    `${computer.name} was offline, so it still lists this phone. Remove it there, in Settings or with vibest device remove.`,
  )
}

const keep = (computer: Computer) => SecureStore.setItemAsync(keyOf(computer.id), JSON.stringify(computer), options)

export const deviceStore: ComputerStore = {
  demoOnly: false,
  read: async () => (await Promise.all((await ids()).map(saved))).flat(),
  add: async (computer) => {
    const known = await ids()

    await keep(computer)

    if (!known.includes(computer.id))
      await SecureStore.setItemAsync(LIST, JSON.stringify([...known, computer.id]), options)
  },
  signedOut: async (id) => {
    for (const computer of await saved(id)) await keep({ ...computer, signedOut: true })
  },
  remove: async (id) => {
    const removed = await saved(id)

    await SecureStore.setItemAsync(LIST, JSON.stringify((await ids()).filter((each) => each !== id)), options)
    await SecureStore.deleteItemAsync(keyOf(id))

    for (const computer of removed) void leave(computer)
  },
}
