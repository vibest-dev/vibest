import { type Computer, signOut } from "@vibest/app-api/pairing"
import { Schema } from "effect"
import * as SecureStore from "expo-secure-store"
import { Alert } from "react-native"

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

const saved = async (id: string): Promise<readonly Computer[]> => {
  const text = await SecureStore.getItemAsync(keyOf(id))

  return text === null ? [] : [Schema.decodeUnknownSync(Saved)(text)]
}

const leave = async (computer: Computer) => {
  if (!computer.url.startsWith("http") || (await signOut(computer))) return
  Alert.alert(
    "Removed on this phone only",
    `${computer.name} did not answer, so it still lists this phone. Remove it there too: run vibest device ls, then vibest device remove with the id of this phone.`,
  )
}

export const deviceStore: ComputerStore = {
  demoOnly: false,
  read: async () => (await Promise.all((await ids()).map(saved))).flat(),
  add: async (computer) => {
    const known = await ids()

    for (const before of await saved(computer.id)) void signOut({ ...before, url: computer.url })

    await SecureStore.setItemAsync(keyOf(computer.id), JSON.stringify(computer), options)

    if (!known.includes(computer.id))
      await SecureStore.setItemAsync(LIST, JSON.stringify([...known, computer.id]), options)
  },
  remove: async (id) => {
    const removed = await saved(id)

    await SecureStore.setItemAsync(LIST, JSON.stringify((await ids()).filter((each) => each !== id)), options)
    await SecureStore.deleteItemAsync(keyOf(id))

    for (const computer of removed) void leave(computer)
  },
}
