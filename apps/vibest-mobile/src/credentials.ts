import { credentialsFromManual, type Credentials } from "@vibest/app-api/pairing"
import * as SecureStore from "expo-secure-store"

const URL_KEY = "vibest.serverUrl"
const TOKEN_KEY = "vibest.token"

export interface CredentialStore {
  readonly demoOnly: boolean
  readonly read: () => Promise<Credentials | null>
  readonly write: (credentials: Credentials) => Promise<void>
  readonly clear: () => Promise<void>
}

export const deviceStore: CredentialStore = {
  demoOnly: false,
  read: async () => {
    const url = await SecureStore.getItemAsync(URL_KEY)
    const token = await SecureStore.getItemAsync(TOKEN_KEY)

    if (url === null || token === null || url === "" || token === "") return null

    return credentialsFromManual(url, token)
  },
  write: async (credentials) => {
    const next = credentialsFromManual(credentials.url, credentials.token)

    await SecureStore.setItemAsync(URL_KEY, next.url)
    await SecureStore.setItemAsync(TOKEN_KEY, next.token)
  },
  clear: async () => {
    await SecureStore.deleteItemAsync(URL_KEY)
    await SecureStore.deleteItemAsync(TOKEN_KEY)
  },
}
