import { useEffect, useRef, useState } from "react"
import { ActivityIndicator, Alert, StyleSheet, View } from "react-native"

import { AppleSignInButton } from "../devices/apple-button"
import { useYourDevices } from "../devices/context.tsx"
import { demoPreviewSnapshot } from "../devices/demo.ts"
import { type ActivePairing, formatNameList, type ServerPhone } from "../devices/protocol.ts"
import { tap } from "../haptics.ts"
import { Icon, ICONS } from "../icon.tsx"
import { useNow } from "../now.ts"
import { IOS } from "../platform.ts"
import { radius, space, useTheme } from "../theme.ts"
import { Button, Callout, ICON_ROW_INSET, ListRow, RowIcon, RowPress, Screen, Section, Txt } from "../ui.tsx"

const DAY_MS = 86_400_000

const seenOnLabel = (seenOn: string | undefined, now: number): string => {
  if (seenOn === undefined) return "Last used today"

  const today = new Date(now).toISOString().slice(0, 10)
  const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${seenOn}T00:00:00Z`)) / DAY_MS)

  if (days <= 0) return "Last used today"

  if (days === 1) return "Last used yesterday"

  if (days < 14) return `Last used ${days} days ago`

  const formatted = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
    Date.parse(`${seenOn}T00:00:00Z`),
  )

  return `Last used ${formatted}`
}

const offlineNote = (names: readonly string[], receiver: string, isIncoming: boolean): string => {
  const list = formatNameList(names)
  const one = names.length === 1

  if (isIncoming)
    return `${list} ${one ? "is" : "are"} off. ${one ? "It" : "They"} will appear here when ${receiver} next reaches ${one ? "it" : "them"}.`

  return `${list} ${one ? "is" : "are"} off. ${receiver} will get ${one ? "it" : "them"} when this device next reaches ${one ? "it" : "them"}.`
}

export function PairingCard({
  pairing,
  busy,
  onAllow,
  onReject,
  onSameNumber,
  onScanInstead,
}: {
  pairing: ActivePairing
  busy: boolean
  onAllow: (pairId: string) => void
  onReject: (pairId: string) => void
  onSameNumber: (pairId: string) => void
  onScanInstead?: () => void
}) {
  const theme = useTheme()

  if (pairing.role === "existing") {
    if (pairing.stage !== "confirm" || pairing.code === undefined) {
      return (
        <View
          style={[styles.card, { backgroundColor: theme.card, borderColor: theme.separator }]}
          testID="pairing-card"
        >
          <Txt kind="label">A new device wants your computers</Txt>
          <View style={styles.waitingRow}>
            <ActivityIndicator color={IOS ? undefined : theme.tint} size="small" />
            <Txt kind="small">Preparing the check number…</Txt>
          </View>
          <Button disabled={busy} kind="plain" onPress={() => onReject(pairing.pairId)} small testID="reject-device">
            Don't allow
          </Button>
        </View>
      )
    }

    const name = pairing.peerName ?? "A new device"

    return (
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.separator }]} testID="pairing-card">
        <View style={styles.cardCopy}>
          <Txt kind="label">{name} wants your computers</Txt>
          <Txt kind="small">Check that {name} shows the same number.</Txt>
        </View>
        <Txt accessibilityLabel={`Check number ${pairing.code}`} style={styles.code} testID="pairing-code">
          {pairing.code}
        </Txt>
        <View style={styles.actions}>
          <Button busy={busy} disabled={busy} onPress={() => onAllow(pairing.pairId)} testID="allow-device">
            Allow
          </Button>
          <Button disabled={busy} kind="plain" onPress={() => onReject(pairing.pairId)} testID="reject-device">
            Don't allow
          </Button>
        </View>
      </View>
    )
  }

  if (pairing.stage !== "confirm" || pairing.code === undefined) {
    return (
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.separator }]} testID="pairing-card">
        <View style={styles.cardCopy}>
          <Txt kind="label">Open Vibest on your iPhone</Txt>
          <Txt kind="small">Open Vibest on a signed-in device to show the check number.</Txt>
        </View>
        <View style={styles.waitingRow}>
          <ActivityIndicator color={IOS ? undefined : theme.tint} size="small" />
          <Txt kind="small">Waiting for your other device…</Txt>
        </View>
        <View style={styles.actions}>
          {onScanInstead === undefined ? null : (
            <Button disabled={busy} kind="secondary" onPress={onScanInstead} testID="scan-instead">
              Scan a code instead
            </Button>
          )}
          <Button disabled={busy} kind="plain" onPress={() => onReject(pairing.pairId)} testID="not-same-number">
            Cancel
          </Button>
        </View>
      </View>
    )
  }

  const peerName = pairing.peerName ?? "your other device"

  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.separator }]} testID="pairing-card">
      <View style={styles.cardCopy}>
        <Txt kind="label">Check the number</Txt>
        <Txt kind="small">Make sure {peerName} shows the same number.</Txt>
      </View>
      <Txt accessibilityLabel={`Check number ${pairing.code}`} style={styles.code} testID="pairing-code">
        {pairing.code}
      </Txt>
      <View style={styles.actions}>
        <Button busy={busy} disabled={busy} onPress={() => onSameNumber(pairing.pairId)} testID="same-number">
          Same number
        </Button>
        <Button disabled={busy} kind="plain" onPress={() => onReject(pairing.pairId)} testID="not-same-number">
          Not the same
        </Button>
      </View>
    </View>
  )
}

export function DevicesScreen({ preview }: { preview?: string } = {}) {
  const theme = useTheme()
  const now = useNow()

  const {
    offered,
    demo,
    ownName,
    snapshot: liveSnapshot,
    signIn,
    sync,
    allow,
    reject,
    confirmSameNumber,
    removeDevice,
    signOut,
    deleteAccount,
    turnOffNews,
  } = useYourDevices()

  const [news, setNews] = useState(false)
  const previewAlerted = useRef(false)
  const previewSnapshot = demo ? demoPreviewSnapshot(preview) : null
  const snapshot = previewSnapshot ?? liveSnapshot

  const {
    account,
    serverPhones,
    trusted,
    pairings,
    incomingPending,
    incomingTooOld,
    removeMissed,
    serviceError,
    busy,
  } = snapshot

  const askRemove = (phoneId: string, name: string) =>
    Alert.alert(
      `Remove ${name}?`,
      `${name} will be signed out of this account and removed from every computer that answers.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => void removeDevice(phoneId) },
      ],
    )

  const askSignOut = () =>
    Alert.alert(
      "Sign out?",
      "This device leaves your account. Your computers and notifications on this device stay as they are.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Sign out", style: "destructive", onPress: () => void signOut() },
      ],
    )

  const askDeleteAccount = () =>
    Alert.alert(
      "Delete account?",
      "This removes all of your devices from the account and ends Sign in with Apple. Your computers and notifications on this device stay as they are.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete account", style: "destructive", onPress: () => void deleteAccount() },
      ],
    )

  useEffect(() => {
    if (!demo || preview !== "remove" || previewAlerted.current) return
    previewAlerted.current = true
    askRemove("10ba682c8ad13513971e8b56881aab8bd702bb807796eca81932c735a94d6e6d", "iPad")
  }, [demo, preview])

  if (!offered) {
    return (
      <Screen>
        <Txt color={theme.mutedForeground}>Your devices is only available on iPhone and iPad.</Txt>
      </Screen>
    )
  }

  if (account === null) {
    return (
      <Screen reading>
        {serviceError === null ? null : (
          <Callout
            action={{ label: "Try again", onPress: () => void signIn(news) }}
            icon={ICONS.offline}
            text="Your computers and notifications go on working."
            title={serviceError}
            tone="idle"
          />
        )}
        <View style={styles.intro}>
          <Txt color={theme.mutedForeground}>
            A new phone or tablet gets your computers with one Allow. Computers you add later come to all of your
            devices.
          </Txt>
        </View>
        <Section>
          <RowPress
            checked={news}
            disabled={busy}
            label="Also send me news about Vibest by e-mail"
            onPress={() => {
              tap()
              setNews((before) => !before)
            }}
            testID="news-tick"
          >
            <Icon color={news ? theme.tint : theme.faint} name={news ? ICONS.checked : ICONS.unchecked} size={22} />
            <Txt style={styles.fill}>Also send me news about Vibest by e-mail</Txt>
          </RowPress>
        </Section>
        <AppleSignInButton busy={busy} disabled={busy} onPress={() => void signIn(news)} testID="apple-sign-in" />
      </Screen>
    )
  }

  const phones: readonly ServerPhone[] = serverPhones.some((phone) => phone.id === account.phoneId)
    ? [
        ...serverPhones.filter((phone) => phone.id === account.phoneId),
        ...serverPhones.filter((phone) => phone.id !== account.phoneId),
      ]
    : [
        {
          id: account.phoneId,
          linkKey: account.linkKey,
          sealKey: account.sealKey,
          canRing: false,
          seenOn: account.seenOn ?? new Date(now).toISOString().slice(0, 10),
        },
        ...serverPhones,
      ]

  const pendingNotices = [
    ...Object.values(trusted).flatMap((peer) =>
      peer.pendingComputers.length === 0
        ? []
        : [
            {
              key: `out-pending-${peer.phoneId}`,
              text: offlineNote(
                peer.pendingComputers.map((each) => each.name),
                peer.name,
                false,
              ),
            },
          ],
    ),
    ...Object.entries(incomingPending).flatMap(([phoneId, item]) =>
      item.computers.length === 0
        ? []
        : [{ key: `in-pending-${phoneId}`, text: offlineNote(item.computers, item.senderName, true) }],
    ),
  ]

  const tooOldNames = [
    ...new Set([
      ...Object.values(trusted).flatMap((peer) => peer.needsUpgradeComputers.map((each) => each.name)),
      ...Object.values(incomingTooOld).flat(),
    ]),
  ]

  return (
    <Screen onRefresh={async () => void (await sync())} reading>
      {serviceError === null ? null : (
        <Callout
          action={{ label: "Try again", onPress: () => void sync() }}
          icon={ICONS.offline}
          text="Your computers and notifications go on working."
          title={serviceError}
          tone="idle"
        />
      )}
      {removeMissed === null ? null : (
        <Callout
          icon={ICONS.asleep}
          text={`${removeMissed.deviceName} was removed, but ${formatNameList(removeMissed.computers)} did not answer. Remove ${removeMissed.deviceName} there, in Settings or with \`vibest device remove\`.`}
          title={`Couldn't reach ${formatNameList(removeMissed.computers)}`}
          tone="needs-you"
        />
      )}
      {pairings.map((pairing) => (
        <PairingCard
          busy={busy}
          key={pairing.pairId}
          onAllow={(pairId) => void allow(pairId)}
          onReject={reject}
          onSameNumber={(pairId) => void confirmSameNumber(pairId)}
          pairing={pairing}
        />
      ))}
      {snapshot.waitingForComputers ? (
        <Callout
          icon={ICONS.waiting}
          text="They will appear here as soon as your other device sends them."
          title="Waiting for your computers"
          tone="idle"
        />
      ) : null}
      {pendingNotices.map((notice) => (
        <Callout icon={ICONS.asleep} key={notice.key} title={notice.text} tone="idle" />
      ))}
      {tooOldNames.map((computerName) => (
        <Callout
          icon={ICONS.info}
          key={`old-${computerName}`}
          title={`${computerName} needs a newer Vibest. Scan its code instead.`}
          tone="needs-you"
        />
      ))}
      <Section inset={ICON_ROW_INSET} title="Devices">
        {phones.map((phone) => {
          const isThis = phone.id === account.phoneId
          const peer = trusted[phone.id]
          const name = isThis ? ownName : (peer?.name ?? "Another device")
          const used = seenOnLabel(phone.seenOn, now)
          const subtitle = isThis || peer !== undefined ? used : `Not allowed yet · ${used}`

          return (
            <ListRow
              detail={isThis ? "This device" : undefined}
              key={phone.id}
              leading={<RowIcon name={ICONS.devices} />}
              subtitle={subtitle}
              testID={isThis ? "device-self" : `device-${phone.id}`}
              title={name}
              trailing={
                isThis ? null : (
                  <Button
                    disabled={busy}
                    kind="plain"
                    label={`Remove ${name}`}
                    onPress={() => askRemove(phone.id, name)}
                    small
                    testID={`remove-device-${phone.id}`}
                  >
                    Remove
                  </Button>
                )
              }
            />
          )
        })}
      </Section>
      {account.news ? (
        <Section title="News">
          <ListRow
            title="News about Vibest by e-mail"
            trailing={
              <Button disabled={busy} kind="plain" onPress={() => void turnOffNews()} small testID="turn-off-news">
                Turn off
              </Button>
            }
          />
        </Section>
      ) : null}
      <Section>
        <ListRow disabled={busy} onPress={askSignOut} testID="sign-out" title="Sign out" />
        <ListRow
          disabled={busy}
          onPress={askDeleteAccount}
          testID="delete-account"
          title="Delete account"
          tone="error"
        />
      </Section>
    </Screen>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  intro: { paddingTop: space.xs },
  card: {
    borderRadius: radius.group,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.md,
  },
  cardCopy: { gap: space.xs },
  waitingRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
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
