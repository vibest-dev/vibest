import type { QueryClient } from "@tanstack/react-query"
import { remoteLayer } from "@vibest/app-api/api"
import { AppProvider, newQueryClient, type Notify } from "@vibest/app-api/context"
import { DEMO_COMPUTERS, DEMO_URL, makeDemo } from "@vibest/app-api/demo"
import { Fleet } from "@vibest/app-api/fleet"
import type { Computer } from "@vibest/app-api/pairing"
import { invalidateFor } from "@vibest/app-api/queries"
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react"

import { useAppOpen } from "./app-open.ts"
import { type Computers, ComputersContext } from "./computers.ts"
import type { ComputerStore } from "./credentials.ts"
import { readLastSeen, writeLastSeen } from "./last-seen.ts"
import { useToast } from "./toast.tsx"
import { Loading, Screen } from "./ui.tsx"

const isDemo = (computers: readonly Computer[]): boolean => computers.some((each) => each.url === DEMO_URL)

const openFleet = (computers: readonly Computer[], queryClient: QueryClient): Fleet => {
  if (isDemo(computers)) {
    const demo = makeDemo()

    return new Fleet(demo.links, demo.lastSeen)
  }

  return new Fleet(
    computers.map((computer) => ({ computer, layer: (signedOut) => remoteLayer(computer, signedOut) })),
    readLastSeen(queryClient),
  )
}

function Connected({
  computers,
  store,
  onChanged,
  children,
}: {
  computers: readonly Computer[]
  store: ComputerStore
  onChanged: () => Promise<void>
  children: ReactNode
}) {
  const toast = useToast()
  const open = useAppOpen()
  const demo = isDemo(computers)

  const { fleet, queryClient } = useMemo(() => {
    const client = newQueryClient((error) => console.warn(error))
    const opened = openFleet(computers, client)

    opened.hear(invalidateFor(client))

    return { fleet: opened, queryClient: client }
  }, [computers])

  useEffect(() => {
    fleet.start()

    return () => {
      if (!demo) writeLastSeen(queryClient, fleet.lastSeen())

      void fleet.stop()
    }
  }, [demo, fleet, queryClient])

  useEffect(() => {
    if (open) {
      fleet.resume()

      return
    }

    if (!demo) writeLastSeen(queryClient, fleet.lastSeen())

    fleet.pause()
  }, [demo, fleet, open, queryClient])

  const services = useMemo(() => {
    const notify: Notify = {
      done: (title) => toast({ text: title }),
      failed: (title, error) => toast({ text: `${title}: ${error.message}`, failed: true }),
    }

    return { api: fleet.api, live: fleet, notify }
  }, [fleet, toast])

  const shared = useMemo<Computers>(
    () => ({
      list: demo ? DEMO_COMPUTERS : computers,
      demo,
      refresh: onChanged,
      remove: (id) => store.remove(id).then(onChanged),
      showDemo: () => store.add(DEMO_COMPUTERS[0]!).then(onChanged),
      leaveDemo: () => store.remove(DEMO_COMPUTERS[0]!.id).then(onChanged),
      lastAnswer: (environmentId) => fleet.lastAnswer(environmentId),
    }),
    [computers, demo, fleet, onChanged, store],
  )

  return (
    <ComputersContext value={shared}>
      <AppProvider queryClient={queryClient} services={services}>
        {children}
      </AppProvider>
    </ComputersContext>
  )
}

export function Connection({ store, children }: { store: ComputerStore; children: ReactNode }) {
  const [computers, setComputers] = useState<readonly Computer[] | null>(null)
  const refresh = useCallback(() => store.read().then(setComputers), [store])

  useEffect(() => void refresh(), [refresh])

  if (computers === null) {
    return (
      <Screen>
        <Loading />
      </Screen>
    )
  }

  return (
    <Connected computers={computers} onChanged={refresh} store={store}>
      {children}
    </Connected>
  )
}
