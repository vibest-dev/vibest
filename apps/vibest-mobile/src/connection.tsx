import type { QueryClient } from "@tanstack/react-query"
import { remoteLayer } from "@vibest/app-api/api"
import { problemOf } from "@vibest/app-api/connection-problem"
import { AppProvider, newQueryClient, type Notify } from "@vibest/app-api/context"
import { DEMO_COMPUTERS, DEMO_URL, makeDemo } from "@vibest/app-api/demo"
import { Fleet } from "@vibest/app-api/fleet"
import { type Computer, httpTo } from "@vibest/app-api/pairing"
import { invalidateFor } from "@vibest/app-api/queries"
import { RECONNECTING } from "@vibest/state/watch-state"
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useAppOpen } from "./app-open.ts"
import { type Computers, ComputersContext } from "./computers.ts"
import type { ComputerStore } from "./credentials.ts"
import { YourDevicesProvider } from "./devices/context.tsx"
import { onNetworkLost, phone } from "./iroh.ts"
import { readLastSeen, writeLastSeen } from "./last-seen.ts"
import { NotificationsProvider } from "./notifications.tsx"
import { useToast } from "./toast.tsx"
import { Loading, Screen } from "./ui.tsx"
import { HomeProvider } from "./use-home.ts"

const isDemo = (computers: readonly Computer[]): boolean => computers.some((each) => each.url === DEMO_URL)

const fleetOf = (computers: readonly Computer[], queryClient: QueryClient, store: ComputerStore): Fleet => {
  if (isDemo(computers)) {
    const demo = makeDemo()

    return new Fleet(demo.links, demo.lastSeen)
  }

  return new Fleet(
    computers.map((computer) => ({
      computer,
      layer: ({ expired }) => {
        const signedOut = () => {
          expired()
          void store.signedOut(computer.id)
        }

        return remoteLayer(computer, { expired: signedOut }, httpTo(computer, phone))
      },
    })),
    readLastSeen(queryClient),
  )
}

const openFleet = (computers: readonly Computer[], queryClient: QueryClient, store: ComputerStore): Fleet => {
  const fleet = fleetOf(computers, queryClient, store)
  const known = new Set<unknown>(fleet.getSnapshot().environments.map(({ environmentId }) => environmentId))

  queryClient.removeQueries({ predicate: ({ queryKey }) => !known.has(queryKey[1]) })
  fleet.events.on(invalidateFor(queryClient))

  return fleet
}

interface Opened {
  readonly computers: readonly Computer[]
  readonly fleet: Fleet
}

function Connected({
  opened: { computers, fleet },
  queryClient,
  store,
  onChanged,
  children,
}: {
  opened: Opened
  queryClient: QueryClient
  store: ComputerStore
  onChanged: () => Promise<readonly Computer[]>
  children: ReactNode
}) {
  const toast = useToast()
  const open = useAppOpen()
  const openRef = useRef(open)

  openRef.current = open

  const demo = isDemo(computers)

  const save = useCallback(() => {
    if (!demo) writeLastSeen(queryClient, fleet.lastSeen())
  }, [demo, fleet, queryClient])

  useEffect(() => {
    fleet.start()
    save()

    return () => void fleet.stop()
  }, [fleet, save])

  useEffect(() => {
    if (demo) return

    return phone.networkBack?.(() => {
      if (!openRef.current) return
      fleet.resume()
      fleet.retry()
    })
  }, [demo, fleet])

  useEffect(() => {
    if (demo) return

    return onNetworkLost(() => {
      for (const { computer, live } of fleet.members) {
        if (live.abort.signal.aborted) continue
        live.pause()
        live.problem = problemOf(new Error("network is unreachable"), computer)
        live.set({ ...live.getSnapshot(), note: RECONNECTING })
      }
    })
  }, [demo, fleet])

  useEffect(() => {
    if (open) {
      fleet.resume()

      return
    }

    save()
    fleet.pause()
  }, [fleet, open, save])

  const services = useMemo(() => {
    const notify: Notify = {
      done: (title) => toast({ text: title }),
      failed: (title) => toast({ text: title, failed: true }),
    }

    return { api: fleet.api, live: fleet, notify }
  }, [fleet, toast])

  const shared = useMemo<Computers>(() => {
    const reload = () => {
      save()

      return onChanged()
    }

    const refresh = () => reload().then(() => undefined)

    return {
      list: demo ? DEMO_COMPUTERS : computers,
      demo,
      refresh,
      wake: () => fleet.resume(),
      readLists: () => fleet.refresh(),
      remove: (id) => store.remove(id).then(refresh),
      showDemo: () => store.add(DEMO_COMPUTERS[0]!).then(refresh),
      leaveDemo: () =>
        store
          .remove(DEMO_COMPUTERS[0]!.id)
          .then(reload)
          .then((left) => left.length > 0),
      lastAnswer: (environmentId) => fleet.lastAnswer(environmentId),
      listReads: (environmentId) => fleet.listReads(environmentId),
      hostName: (environmentId) => fleet.hostName(environmentId),
      way: (environmentId) => fleet.way(environmentId),
      onConnected: (listener) =>
        fleet.events.on((item) => {
          if (item.type === "server.connected") listener(item.environmentId)
        }),
    }
  }, [computers, demo, fleet, onChanged, save, store])

  return (
    <ComputersContext value={shared}>
      <AppProvider queryClient={queryClient} services={services}>
        <HomeProvider>
          <NotificationsProvider>
            <YourDevicesProvider saveComputer={(computer) => store.add(computer)}>{children}</YourDevicesProvider>
          </NotificationsProvider>
        </HomeProvider>
      </AppProvider>
    </ComputersContext>
  )
}

export function Connection({ store, children }: { store: ComputerStore; children: ReactNode }) {
  const [queryClient] = useState(() => newQueryClient((error) => console.warn(error)))
  const [opened, setOpened] = useState<Opened | null>(null)

  const refresh = useCallback(async () => {
    const computers = await store.read()

    setOpened({ computers, fleet: openFleet(computers, queryClient, store) })

    return computers
  }, [queryClient, store])

  useEffect(() => void refresh(), [refresh])

  if (opened === null) {
    return (
      <Screen>
        <Loading />
      </Screen>
    )
  }

  return (
    <Connected onChanged={refresh} opened={opened} queryClient={queryClient} store={store}>
      {children}
    </Connected>
  )
}
