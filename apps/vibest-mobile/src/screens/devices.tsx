import { useState } from "react"
import { Alert, StyleSheet } from "react-native"

import { AppleSignInButton } from "../devices/apple-button.tsx"
import { ComputersToCome, PairingCard, ServiceProblem, StepCard } from "../devices/cards.tsx"
import { useWatchDevices, useYourDevices } from "../devices/context.tsx"
import { formatNameList } from "../devices/protocol.ts"
import { deviceNameOf, isWaitingForComputers, phonesToAsk, type Removal } from "../devices/store.ts"
import { tap } from "../haptics.ts"
import { Icon, ICONS } from "../icon.tsx"
import { useNow } from "../now.ts"
import { useTheme } from "../theme.ts"
import { Button, Callout, ICON_ROW_INSET, ListRow, RowIcon, RowPress, Screen, Section, Txt } from "../ui.tsx"

const DAY_MS = 86_400_000

const SEND_NEWS = "Also send me news about Vibest by e\u2011mail"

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

const REMOVE_THERE = "in Settings or with `vibest device remove`"

function Removed({ removal: { deviceName, from, missed } }: { removal: Removal }) {
  if (missed.length > 0)
    return (
      <Callout
        icon={ICONS.asleep}
        text={`${from.length === 0 ? "" : `It was removed from ${formatNameList(from)}. `}Remove ${deviceName} there, ${REMOVE_THERE}.`}
        title={`${formatNameList(missed)} did not answer, so ${deviceName} still has access there.`}
        tone="needs-you"
      />
    )

  return from.length === 0 ? (
    <Callout
      icon={ICONS.info}
      text={`This device does not know which computers it has access to. Remove it on each of them, ${REMOVE_THERE}.`}
      title={`${deviceName} was only signed out of your account.`}
      tone="needs-you"
    />
  ) : (
    <Callout
      icon={ICONS.info}
      text={`If it has access to other computers, remove it there, ${REMOVE_THERE}.`}
      title={`${deviceName} was removed from ${formatNameList(from)}.`}
      tone="idle"
    />
  )
}

export function DevicesScreen() {
  const theme = useTheme()
  const now = useNow()
  const { offered, ownName, snapshot, store } = useYourDevices()
  const [news, setNews] = useState(false)
  const { account, asking, serverPhones, trusted, pairings, removal, busy } = snapshot
  const isWaiting = isWaitingForComputers(snapshot)

  useWatchDevices()

  const askRemove = (phoneId: string, name: string) => {
    const known = Object.values(trusted[phoneId]?.computers ?? {}).map((computer) => computer.name)

    Alert.alert(
      `Remove ${name}?`,
      known.length === 0
        ? `${name} will be signed out of this account. This device does not know which computers it has access to: remove it on each of them, in Settings or with vibest device remove.`
        : `${name} will be signed out of this account and removed from ${formatNameList(known)}. One that does not answer, and any other computer, lets it in until you remove it there.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => void store.removeDevice(phoneId) },
      ],
    )
  }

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
      "This removes all of your devices from the account and ends Sign in with Apple. Your computers and notifications on this device stay as they are. Your other devices keep their access too, until you remove them on the computer.",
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
            label={SEND_NEWS}
            onPress={() => {
              tap()
              setNews((before) => !before)
            }}
            testID="news-tick"
          >
            <Icon color={news ? theme.tint : theme.faint} name={news ? ICONS.checked : ICONS.unchecked} size={22} />
            <Txt style={styles.fill}>{SEND_NEWS}</Txt>
          </RowPress>
        </Section>
        <AppleSignInButton busy={busy} disabled={busy} onPress={() => void store.signIn(news)} testID="apple-sign-in" />
      </Screen>
    )
  }

  return (
    <Screen onRefresh={async () => void (await store.sync())} reading>
      <ServiceProblem onRetry={() => void store.sync()} text={STILL_WORKS} />
      {removal === null ? null : <Removed removal={removal} />}
      {pairings.map((pairing) => (
        <PairingCard key={pairing.pairId} pairing={pairing} />
      ))}
      {isWaiting ? <StepCard title="Your computers are on their way" waiting="Waiting for your other device…" /> : null}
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

          const name = deviceNameOf(snapshot, id)

          return (
            <ListRow
              key={id}
              leading={<RowIcon name={ICONS.devices} />}
              subtitle={trusted[id] === undefined ? "Not allowed yet" : seenOnLabel(seenOn, now)}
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
      {(isWaiting || asking === "refused") && phonesToAsk(snapshot).length > 0 ? (
        <Button disabled={busy} kind="secondary" onPress={() => void store.askAgain()} testID="ask-again">
          Ask again
        </Button>
      ) : null}
      {account.news ? (
        <Section title="News">
          <ListRow
            title={"News about Vibest by e\u2011mail"}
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
