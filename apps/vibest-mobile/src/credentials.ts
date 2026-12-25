import type { Computer } from "@vibest/app-api/pairing"
import { Schema } from "effect"
import * as SecureStore from "expo-secure-store"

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
  }),
)

export interface ComputerStore {
  readonly demoOnly: boolean
  readonly read: () => Promise<readonly Computer[]>
  readonly add: (computer: Computer) => Promise<void>
  readonly remove: (id: string) => Promise<void>
}

const ids = async (): Promise<readonly string[]> =>
  Schema.decodeUnknownSync(Ids)((await SecureStore.getItemAsync(LIST)) ?? "[]")

export const deviceStore: ComputerStore = {
  demoOnly: false,
  read: async () => {
    const saved = await Promise.all((await ids()).map((id) => SecureStore.getItemAsync(keyOf(id))))

    return saved.flatMap((text) => (text === null ? [] : [Schema.decodeUnknownSync(Saved)(text)]))
  },
  add: async (computer) => {
    const known = await ids()

    await SecureStore.setItemAsync(keyOf(computer.id), JSON.stringify(computer), options)

    if (!known.includes(computer.id))
      await SecureStore.setItemAsync(LIST, JSON.stringify([...known, computer.id]), options)
  },
  remove: async (id) => {
    await SecureStore.setItemAsync(LIST, JSON.stringify((await ids()).filter((each) => each !== id)), options)
    await SecureStore.deleteItemAsync(keyOf(id))
  },
}
