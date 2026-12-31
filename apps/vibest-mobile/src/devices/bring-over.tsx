import { useRouter } from "expo-router"
import type { ReactNode } from "react"

import { DEVICES } from "../routes.ts"
import { Button, Screen, Section } from "../ui.tsx"
import { ComputersToCome, PairingCard, ServiceProblem, StepCard } from "./cards.tsx"
import { useYourDevices } from "./context.tsx"
import type { TrustedPeer } from "./protocol.ts"
import { type DevicesSnapshot, isWaitingForComputers } from "./store.ts"

const isMissingSome = (peers: readonly TrustedPeer[]): boolean =>
  peers.some(({ theirPending, theirTooOld }) => theirPending.length > 0 || theirTooOld.length > 0)

export const isBringingOver = (snapshot: DevicesSnapshot): boolean => {
  const { account, asking, pairings, trusted } = snapshot
  const peers = Object.values(trusted)

  return (
    account !== null &&
    (asking === "due" ||
      pairings.length > 0 ||
      isWaitingForComputers(snapshot) ||
      isMissingSome(peers) ||
      (peers.length === 0 && asking !== "refused"))
  )
}

export const hasBrought = ({ trusted }: DevicesSnapshot): boolean =>
  Object.values(trusted).some(({ computers }) => Object.keys(computers).length > 0)

export function BringOver({ head, onScan }: { head: ReactNode; onScan: () => void }) {
  const router = useRouter()
  const { snapshot, store } = useYourDevices()
  const { asking, pairings, trusted } = snapshot
  const pairing = pairings.find(({ stage }) => stage === "confirm") ?? pairings[0]
  const peers = Object.values(trusted)

  return (
    <Screen reading>
      {head}
      <ServiceProblem onRetry={() => void store.sync()} text="You can still connect by scanning a code." />
      {pairing === undefined ? null : <PairingCard pairing={pairing} />}
      {pairing === undefined && peers.length > 0 && (isWaitingForComputers(snapshot) || !isMissingSome(peers)) ? (
        <StepCard title="Your computers are on their way" waiting="Waiting for your other device…" />
      ) : null}
      {pairing === undefined && peers.length === 0 && asking === "due" ? (
        <StepCard title="Looking for your other devices" waiting="One moment…" />
      ) : null}
      {pairing === undefined && peers.length === 0 && asking !== "due" ? (
        <StepCard
          text="Open Settings there, then Your devices, and sign in with Apple."
          title="Sign in on your other device too"
          waiting="Waiting for your other device…"
        />
      ) : null}
      <ComputersToCome />
      <Section bare>
        <Button kind="secondary" onPress={onScan} testID="scan-instead">
          Scan a code instead
        </Button>
        <Button kind="plain" onPress={() => router.push(DEVICES)} testID="to-your-devices">
          Your devices
        </Button>
      </Section>
    </Screen>
  )
}
