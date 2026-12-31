import type { Computer } from "@vibest/app-api/pairing"
import { type ReactNode, useEffect, useRef } from "react"

import { useComputers } from "../computers.ts"
import { Button, Screen } from "../ui.tsx"
import { ComputersToCome, PairingCard, ServiceProblem, StepCard } from "./cards.tsx"
import { useWatchDevices, useYourDevices } from "./context.tsx"
import type { DevicesSnapshot } from "./store.ts"

export const isBringingOver = ({ account, pairings, trusted, waitingForComputers }: DevicesSnapshot): boolean => {
  const peers = Object.values(trusted)

  return (
    account !== null &&
    (pairings.length > 0 ||
      waitingForComputers ||
      peers.length === 0 ||
      peers.some(({ theirPending, theirTooOld }) => theirPending.length > 0 || theirTooOld.length > 0))
  )
}

export function BringOver({
  head,
  onConnected,
  onScan,
}: {
  head: ReactNode
  onConnected: (computer: Computer) => void
  onScan: () => void
}) {
  const { list } = useComputers()
  const { snapshot, store } = useYourDevices()
  const known = useRef(list.length)
  const { pairings, trusted, waitingForComputers } = snapshot
  const pairing = pairings.find(({ stage }) => stage === "confirm") ?? pairings[0]

  useWatchDevices()

  useEffect(() => {
    const brought = list[known.current]

    known.current = list.length

    if (brought !== undefined) onConnected(brought)
  }, [list, onConnected])

  return (
    <Screen reading>
      {head}
      <ServiceProblem onRetry={() => void store.sync()} text="You can still connect by scanning a code." />
      {pairing === undefined ? null : <PairingCard onRejected={onScan} pairing={pairing} />}
      {pairing === undefined && waitingForComputers ? (
        <StepCard title="Your computers are on their way" waiting="Waiting for your other device…" />
      ) : null}
      {pairing === undefined && !waitingForComputers && Object.keys(trusted).length === 0 ? (
        <StepCard
          text="Open Settings there, then Your devices, and sign in with Apple."
          title="Sign in on your other device too"
          waiting="Waiting for your other device…"
        />
      ) : null}
      <ComputersToCome />
      <Button kind="secondary" onPress={onScan} testID="scan-instead">
        Scan a code instead
      </Button>
    </Screen>
  )
}
