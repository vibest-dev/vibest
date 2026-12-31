import { DeviceAddUnsupported } from "@vibest/app-api/connection-problem"
import type { ReactNode } from "react"
import { ActivityIndicator, StyleSheet, View } from "react-native"

import { useComputers } from "../computers.ts"
import { ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { radius, space, useTheme } from "../theme.ts"
import { Button, Callout, Txt } from "../ui.tsx"
import { useYourDevices } from "./context.tsx"
import { type ActivePairing, formatNameList } from "./protocol.ts"

export function StepCard({
  title,
  text,
  waiting,
  children,
}: {
  title: string
  text?: string
  waiting?: string
  children?: ReactNode
}) {
  const theme = useTheme()

  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.separator }]} testID="step-card">
      <View style={styles.words}>
        <Txt kind="label">{title}</Txt>
        {text === undefined ? null : <Txt kind="small">{text}</Txt>}
      </View>
      {waiting === undefined ? null : (
        <View style={styles.waiting}>
          <ActivityIndicator color={IOS ? undefined : theme.tint} size="small" />
          <Txt kind="small">{waiting}</Txt>
        </View>
      )}
      {children}
    </View>
  )
}

export function PairingCard({
  pairing: { pairId, role, stage, code, peerName },
  onRejected,
}: {
  pairing: ActivePairing
  onRejected?: () => void
}) {
  const { snapshot, store } = useYourDevices()
  const hasComputers = useComputers().list.length > 0
  const { busy } = snapshot
  const allows = role === "existing"

  const reject = () => {
    store.reject(pairId)
    onRejected?.()
  }

  const asks = allows && hasComputers ? `${peerName ?? "A new device"} wants your computers` : undefined
  const peer = peerName ?? "your other device"
  const other = allows || hasComputers ? "other device" : "iPhone"

  if (stage !== "confirm" || code === undefined)
    return (
      <StepCard title={asks ?? `Open Vibest on your ${other}`} waiting="Waiting for your other device…">
        {onRejected === undefined ? (
          <Button disabled={busy} kind="plain" onPress={reject} testID="reject-device">
            {allows ? "Don't allow" : "Cancel"}
          </Button>
        ) : null}
      </StepCard>
    )

  return (
    <StepCard
      text={asks === undefined ? undefined : `Check that ${peer} shows the same number.`}
      title={asks ?? `Does ${peer} show the same number?`}
    >
      <Txt accessibilityLabel={`Number ${code}`} style={styles.code} testID="pairing-code">
        {code}
      </Txt>
      <View style={styles.actions}>
        <Button busy={busy} disabled={busy} onPress={() => void store.trust(pairId)} testID="trust-device">
          {allows ? "Allow" : "Same number"}
        </Button>
        <Button disabled={busy} kind="plain" onPress={reject} testID="reject-device">
          {allows ? "Don't allow" : "Not the same"}
        </Button>
      </View>
    </StepCard>
  )
}

export function ServiceProblem({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { serviceError } = useYourDevices().snapshot

  return serviceError === null ? null : (
    <Callout
      action={{ label: "Try again", onPress: onRetry }}
      icon={ICONS.offline}
      text={text}
      title={serviceError}
      tone="idle"
    />
  )
}

const areOff = (names: readonly string[], then: string): string =>
  `${formatNameList(names)} ${names.length === 1 ? "is" : "are"} off. ${then}`

const them = (names: readonly string[]): string => (names.length === 1 ? "it" : "them")

export function ComputersToCome() {
  const peers = Object.values(useYourDevices().snapshot.trusted)

  const off = peers.flatMap(({ name, pending, theirPending }) => {
    const own = pending.map((each) => each.name)

    return [
      own.length === 0 ? [] : areOff(own, `${name} gets ${them(own)} when this device next reaches ${them(own)}.`),
      theirPending.length === 0
        ? []
        : areOff(
            theirPending,
            `This device gets ${them(theirPending)} when ${name} next reaches ${them(theirPending)}.`,
          ),
    ].flat()
  })

  const tooOld = new Set(peers.flatMap((peer) => [...peer.tooOld.map(({ name }) => name), ...peer.theirTooOld]))

  return (
    <>
      {off.map((text) => (
        <Callout icon={ICONS.asleep} key={text} title={text} tone="idle" />
      ))}
      {[...tooOld].map((name) => (
        <Callout icon={ICONS.info} key={name} title={DeviceAddUnsupported.of(name).message} tone="needs-you" />
      ))}
    </>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.group,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.md,
  },
  words: { gap: space.xs },
  waiting: { flexDirection: "row", alignItems: "center", gap: space.sm },
  code: {
    fontSize: 36,
    lineHeight: 42,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    letterSpacing: 4,
    textAlign: "center",
    paddingVertical: space.sm,
  },
  actions: { gap: space.xs },
})
