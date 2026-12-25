import { remoteLayer, promiseApi, type AppServices } from "@vibest/app-api/api"
import { problemOf } from "@vibest/app-api/connection-problem"
import { newQueryClient, AppProvider } from "@vibest/app-api/context"
import { DEMO_URL, makeDemo } from "@vibest/app-api/demo"
import { LiveStore } from "@vibest/app-api/live"
import type { Computer } from "@vibest/app-api/pairing"
import { invalidateFor } from "@vibest/app-api/queries"
import { type Layer, ManagedRuntime } from "effect"
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react"
import { Alert } from "react-native"

import { useAppOpen } from "./app-open.ts"
import { Connect } from "./connect.tsx"
import type { ComputerStore } from "./credentials.ts"
import { Note, Screen } from "./ui.tsx"

const DisconnectContext = createContext<() => void>(() => undefined)

export const useDisconnect = () => useContext(DisconnectContext)

const alerts = {
  done: () => undefined,
  failed: (title: string, error: Error) => Alert.alert(title, error.message),
}

class SignedOutRelay {
  live: LiveStore | undefined
}

const layerFor = (computer: Computer, relay: SignedOutRelay): Layer.Layer<AppServices> => {
  const signedOut = { expired: () => relay.live?.signedOut() }

  return computer.url === DEMO_URL ? makeDemo().layer(signedOut) : remoteLayer(computer, signedOut)
}

function Connected({
  computer,
  onDisconnect,
  children,
}: {
  computer: Computer
  onDisconnect: () => void
  children: ReactNode
}) {
  const open = useAppOpen()

  const session = useMemo(() => {
    const queryClient = newQueryClient()
    const relay = new SignedOutRelay()
    const runtime = ManagedRuntime.make(layerFor(computer, relay))
    const api = promiseApi(runtime)

    const live = new LiveStore(api, invalidateFor(queryClient), undefined, undefined, (failure) =>
      problemOf(failure, computer),
    )

    relay.live = live
    void live.start()

    return { services: { api, live, notify: alerts }, queryClient, runtime }
  }, [computer])

  useEffect(() => {
    if (open) session.services.live.resume()
    else session.services.live.pause()
  }, [session, open])

  useEffect(() => {
    const { live } = session.services

    const stop = live.subscribe(() => {
      if (live.expired) onDisconnect()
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

export function Connection({ store, children }: { store: ComputerStore; children: ReactNode }) {
  const [computers, setComputers] = useState<readonly Computer[]>()
  const computer = computers?.at(-1)

  useEffect(() => {
    void store.read().then(setComputers)
  }, [store])

  const disconnect = useMemo(
    () => () => {
      if (computer !== undefined) void store.remove(computer.id).then(() => store.read().then(setComputers))
    },
    [store, computer],
  )

  if (computers === undefined) {
    return (
      <Screen>
        <Note>Loading…</Note>
      </Screen>
    )
  }

  if (computer === undefined)
    return <Connect onConnected={(added) => setComputers([...computers, added])} store={store} />

  return (
    <DisconnectContext value={disconnect}>
      <Connected computer={computer} onDisconnect={disconnect}>
        {children}
      </Connected>
    </DisconnectContext>
  )
}
