import { credentialsFromManual, type Credentials } from "@vibest/app-api/pairing"
import * as SecureStore from "expo-secure-store"
import { Platform } from "react-native"

const URL_KEY = "vibest.serverUrl"
const TOKEN_KEY = "vibest.token"

export interface CredentialStore {
  readonly read: () => Promise<Credentials | null>
  readonly write: (credentials: Credentials) => Promise<void>
  readonly clear: () => Promise<void>
}

const readValue = async (key: string): Promise<string | null> => {
  if (Platform.OS === "web") return globalThis.localStorage?.getItem(key) ?? null

  return SecureStore.getItemAsync(key)
}

const writeValue = async (key: string, value: string): Promise<void> => {
  if (Platform.OS === "web") {
    globalThis.localStorage?.setItem(key, value)

    return
  }

  await SecureStore.setItemAsync(key, value)
}

const removeValue = async (key: string): Promise<void> => {
  if (Platform.OS === "web") {
    globalThis.localStorage?.removeItem(key)

    return
  }

  await SecureStore.deleteItemAsync(key)
}

export const deviceStore: CredentialStore = {
  read: async () => {
    const url = await readValue(URL_KEY)
    const token = await readValue(TOKEN_KEY)

    if (url === null || token === null || url === "" || token === "") return null

    return credentialsFromManual(url, token)
  },
  write: async (credentials) => {
    const next = credentialsFromManual(credentials.url, credentials.token)

    await writeValue(URL_KEY, next.url)
    await writeValue(TOKEN_KEY, next.token)
  },
  clear: async () => {
    await removeValue(URL_KEY)
    await removeValue(TOKEN_KEY)
  },
}
