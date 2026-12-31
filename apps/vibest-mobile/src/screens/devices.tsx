import { useState } from "react"
import { Alert, StyleSheet } from "react-native"

import { AppleSignInButton } from "../devices/apple-button.tsx"
import { ComputersToCome, PairingCard, ServiceProblem, StepCard } from "../devices/cards.tsx"
import { useWatchDevices, useYourDevices } from "../devices/context.tsx"
import { formatNameList } from "../devices/protocol.ts"
import { tap } from "../haptics.ts"
import { Icon, ICONS } from "../icon.tsx"
import { useNow } from "../now.ts"
import { useTheme } from "../theme.ts"
import { Button, Callout, ICON_ROW_INSET, ListRow, RowIcon, RowPress, Screen, Section, Txt } from "../ui.tsx"

const DAY_MS = 86_400_000

const STILL_WORKS = "Your computers and notifications go on working."

const seenOnLabel = (seenOn: string, now: number): string => {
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

export function DevicesScreen() {
  const theme = useTheme()
  const now = useNow()
  const { offered, ownName, snapshot, store } = useYourDevices()
  const [news, setNews] = useState(false)
  const { account, serverPhones, trusted, pairings, removeMissed, busy, waitingForComputers } = snapshot

  useWatchDevices()

  const askRemove = (phoneId: string, name: string) =>
    Alert.alert(
      `Remove ${name}?`,
      `${name} will be signed out of this account and removed from every computer that answers.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => void store.removeDevice(phoneId) },
      ],
    )

  const askSignOut = () =>
    Alert.alert(
      "Sign out?",
      "This device leaves your account. Your computers and notifications on this device stay as they are.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Sign out", style: "destructive", onPress: () => void store.signOut() },
      ],
    )

  const askDeleteAccount = () =>
    Alert.alert(
      "Delete account?",
      "This removes all of your devices from the account and ends Sign in with Apple. Your computers and notifications on this device stay as they are.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete account", style: "destructive", onPress: () => void store.deleteAccount() },
      ],
    )

  if (!offered) {
    return (
      <Screen>
        <Txt color={theme.mutedForeground}>Your devices is not available here.</Txt>
      </Screen>
    )
  }

  if (account === null) {
    return (
      <Screen reading>
        <ServiceProblem onRetry={() => void store.signIn(news)} text={STILL_WORKS} />
        <Txt color={theme.mutedForeground}>
          A new phone or tablet gets your computers with one Allow. Computers you add later come to all of your devices.
        </Txt>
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
        <AppleSignInButton busy={busy} disabled={busy} onPress={() => void store.signIn(news)} testID="apple-sign-in" />
      </Screen>
    )
  }

  return (
    <Screen onRefresh={async () => void (await store.sync())} reading>
      <ServiceProblem onRetry={() => void store.sync()} text={STILL_WORKS} />
      {removeMissed === null ? null : (
        <Callout
          icon={ICONS.asleep}
          text={`Remove ${removeMissed.deviceName} there, in Settings or with \`vibest device remove\`.`}
          title={`${formatNameList(removeMissed.computers)} did not answer, so ${removeMissed.deviceName} still has access there.`}
          tone="needs-you"
        />
      )}
      {pairings.map((pairing) => (
        <PairingCard key={pairing.pairId} pairing={pairing} />
      ))}
      {waitingForComputers ? (
        <StepCard title="Your computers are on their way" waiting="Waiting for your other device…" />
      ) : null}
      <ComputersToCome />
      <Section inset={ICON_ROW_INSET} title="Devices">
        <ListRow
          detail="This device"
          leading={<RowIcon name={ICONS.devices} />}
          subtitle="Last used today"
          testID="device-self"
          title={ownName}
        />
        {serverPhones.flatMap(({ id, seenOn }) => {
          if (id === account.phoneId) return []

          const pairing = pairings.find(({ peerPhoneId }) => peerPhoneId === id)
          const name = trusted[id]?.name ?? pairing?.peerName ?? "Another device"
          const used = seenOnLabel(seenOn, now)

          return (
            <ListRow
              key={id}
              leading={<RowIcon name={ICONS.devices} />}
              subtitle={trusted[id] === undefined ? `Not allowed yet · ${used}` : used}
              testID={`device-${id}`}
              title={name}
              trailing={
                <Button
                  disabled={busy}
                  kind="plain"
                  label={`Remove ${name}`}
                  onPress={() => askRemove(id, name)}
                  small
                  testID={`remove-device-${id}`}
                >
                  Remove
                </Button>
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
              <Button
                disabled={busy}
                kind="plain"
                onPress={() => void store.turnOffNews()}
                small
                testID="turn-off-news"
              >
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

const styles = StyleSheet.create({ fill: { flex: 1 } })
