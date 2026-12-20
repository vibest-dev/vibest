import { remoteLayer, promiseApi, type AppServices } from "@vibest/app-api/api"
import { newQueryClient, AppProvider } from "@vibest/app-api/context"
import { DEMO_URL, makeDemo } from "@vibest/app-api/demo"
import { LiveStore, TOKEN_REFUSED } from "@vibest/app-api/live"
import type { Credentials } from "@vibest/app-api/pairing"
import { invalidateFor } from "@vibest/app-api/queries"
import { SeenStore } from "@vibest/app-api/seen"
import { type Layer, ManagedRuntime } from "effect"
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react"
import { Alert } from "react-native"

import { Connect } from "./connect.tsx"
import type { CredentialStore } from "./credentials.ts"
import { Muted, Screen } from "./ui.tsx"

const DisconnectContext = createContext<() => void>(() => undefined)

export const useDisconnect = () => useContext(DisconnectContext)

const alerts = {
  done: () => undefined,
  failed: (title: string, error: Error) => Alert.alert(title, error.message),
}

class SignedOutRelay {
  live: LiveStore | undefined
}

const layerFor = (credentials: Credentials, relay: SignedOutRelay): Layer.Layer<AppServices> => {
  const signedOut = { expired: () => relay.live?.signedOut() }

  return credentials.url === DEMO_URL ? makeDemo().layer(signedOut) : remoteLayer(credentials, signedOut)
}

function Connected({
  credentials,
  onDisconnect,
  children,
}: {
  credentials: Credentials
  onDisconnect: () => void
  children: ReactNode
}) {
  const session = useMemo(() => {
    const queryClient = newQueryClient()
    const relay = new SignedOutRelay()
    const runtime = ManagedRuntime.make(layerFor(credentials, relay))
    const api = promiseApi(runtime)
    const live = new LiveStore(api, invalidateFor(queryClient), undefined, TOKEN_REFUSED)

    relay.live = live
    void live.start()

    return { services: { api, live, notify: alerts, seen: new SeenStore() }, queryClient, runtime }
  }, [credentials])

  useEffect(() => {
    const { live } = session.services

    const stop = live.subscribe(() => {
      if (live.getSnapshot().note === TOKEN_REFUSED) onDisconnect()
    })

    return () => {
      stop()
      live.stop()
      void session.runtime.dispose()
    }
  }, [session, onDisconnect])

  return (
    <AppProvider queryClient={session.queryClient} services={session.services}>
      {children}
    </AppProvider>
  )
}

export function Connection({ store, children }: { store: CredentialStore; children: ReactNode }) {
  const [credentials, setCredentials] = useState<Credentials | null | undefined>(undefined)

  useEffect(() => {
    void store.read().then(setCredentials)
  }, [store])

  const disconnect = useMemo(() => () => void store.clear().then(() => setCredentials(null)), [store])

  if (credentials === undefined) {
    return (
      <Screen>
        <Muted>Loading…</Muted>
      </Screen>
    )
  }

  if (credentials === null) return <Connect onConnected={() => void store.read().then(setCredentials)} store={store} />

  return (
    <DisconnectContext value={disconnect}>
      <Connected credentials={credentials} onDisconnect={disconnect}>
        {children}
      </Connected>
    </DisconnectContext>
  )
}
