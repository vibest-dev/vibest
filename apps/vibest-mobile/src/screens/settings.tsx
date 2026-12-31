import { useLive } from "@vibest/app-api/context"
import type { VibestEnvironment } from "@vibest/state/vibest-model"
import Constants from "expo-constants"
import { useRouter } from "expo-router"
import { Linking, StyleSheet, View } from "react-native"

import { computerLook } from "../computer-state.ts"
import { useComputers, useWay } from "../computers.ts"
import { useYourDevices } from "../devices/context.tsx"
import { Logo, StatusDot, ThingTile, TILE_LG, TILE_SM } from "../marks.tsx"
import { environmentNotificationNote, useNotifications } from "../notifications.tsx"
import { changePreferences, type Preferences, showAppearance, usePreferences } from "../preferences.ts"
import { computerHref, CONNECT, DEVICES } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { Toggle } from "../toggle"
import { ICON_ROW_INSET, ListRow, RowIcon, RowMark, Screen, Section, Segment, Txt } from "../ui.tsx"

const SITE = "https://github.com/vibest-dev/vibest"

const APPEARANCES: readonly { readonly id: Preferences["appearance"]; readonly label: string }[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
]

function EnvironmentRow({ environmentId, name, status }: VibestEnvironment) {
  const router = useRouter()
  const { text, tone } = computerLook(status)
  const { active, needsUpgrade } = useNotifications()
  const way = useWay(environmentId)

  return (
    <ListRow
      chevron
      detail={text}
      label={`${name}, ${text}`}
      leading={
        <RowMark>
          <ThingTile id="machine" size={TILE_SM} />
        </RowMark>
      }
      lines={3}
      onPress={() => router.push(computerHref(environmentId))}
      subtitle={environmentNotificationNote(way, needsUpgrade(environmentId), active)}
      title={name}
      trailing={<StatusDot tone={tone} />}
    />
  )
}

function YourDevicesSection() {
  const router = useRouter()
  const { offered, snapshot } = useYourDevices()

  if (!offered) return null

  const { account, serverPhones, pairings } = snapshot
  const waiting = pairings.some((each) => each.role === "existing")
  const count = Math.max(serverPhones.length, account === null ? 0 : 1)

  const detail = waiting
    ? "New device"
    : account === null
      ? "Not signed in"
      : `${count} ${count === 1 ? "device" : "devices"}`

  return (
    <Section inset={ICON_ROW_INSET}>
      <ListRow
        chevron
        detail={detail}
        label={`Your devices, ${detail}`}
        leading={<RowIcon name="devices" />}
        onPress={() => router.push(DEVICES)}
        testID="your-devices-row"
        title="Your devices"
      />
    </Section>
  )
}

function NotificationsSection() {
  const theme = useTheme()
  const { offered, enabled, permission, busy, turnOn, turnOff, openSettings } = useNotifications()

  if (!offered) return null

  const denied = permission === "denied"

  return (
    <Section
      footer={
        denied
          ? "Allow notifications for Vibest in iPhone Settings to ring when an agent needs you."
          : "One switch for all directly connected environments."
      }
      inset={ICON_ROW_INSET}
      title="Notifications"
    >
      <ListRow
        leading={<RowIcon name="attention" />}
        subtitle={denied ? "Off in iPhone Settings" : undefined}
        testID="notifications-row"
        title="Ring when an agent needs you"
        trailing={
          <Toggle
            disabled={busy}
            label="Ring when an agent needs you"
            onChange={(next) => {
              if (denied) {
                void openSettings()

                return
              }

              void (next ? turnOn() : turnOff())
            }}
            value={enabled && !denied}
          />
        }
      />
      {denied ? (
        <ListRow
          chevron
          leading={<RowIcon color={theme.tint} name="settings" />}
          onPress={() => void openSettings()}
          testID="open-notification-settings"
          title="Open iPhone Settings"
        />
      ) : null}
    </Section>
  )
}

export function SettingsScreen() {
  const theme = useTheme()
  const router = useRouter()
  const environments = useLive((state) => state.environments)
  const { demo, showDemo, leaveDemo } = useComputers()
  const { appearance } = usePreferences()

  return (
    <Screen>
      <Section
        footer={demo ? "The demo runs on this phone alone." : undefined}
        inset={ICON_ROW_INSET}
        title="Environments"
      >
        {environments.map((environment) => (
          <EnvironmentRow key={environment.environmentId} {...environment} />
        ))}
        {demo ? null : (
          <ListRow
            leading={<RowIcon color={theme.tint} name="plus" />}
            onPress={() => router.push(CONNECT)}
            testID="add-computer"
            title="Add an environment"
          />
        )}
      </Section>
      <YourDevicesSection />
      <NotificationsSection />
      <Section bare title="Appearance">
        <Segment
          onChange={(id) => {
            const next = APPEARANCES.find((each) => each.id === id)?.id ?? "system"

            changePreferences({ appearance: next })
            showAppearance(next)
          }}
          options={APPEARANCES}
          value={appearance}
        />
      </Section>
      <Section inset={ICON_ROW_INSET} title="Demo">
        <ListRow
          leading={<RowIcon name={demo ? "log-out" : "play-square"} />}
          onPress={() => {
            if (!demo) {
              void showDemo()

              return
            }

            void leaveDemo().then((paired) => {
              if (paired) return

              if (router.canDismiss()) router.dismissAll()
              router.replace(CONNECT)
            })
          }}
          subtitle={demo ? undefined : "Made-up environments and agents. Yours come back when you leave it."}
          testID="demo"
          title={demo ? "Leave the demo" : "Show the demo"}
        />
      </Section>
      <Section inset={ICON_ROW_INSET} title="About">
        <ListRow detail={Constants.expoConfig?.version} leading={<RowIcon name="info" />} title="Version" />
        <ListRow
          leading={<RowIcon name="external-link" />}
          onPress={() => void Linking.openURL(SITE)}
          title="Vibest on GitHub"
        />
      </Section>
      <View style={styles.foot}>
        <Logo size={TILE_LG} />
        <Txt kind="small">Vibest</Txt>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  foot: { alignItems: "center", gap: space.sm, paddingVertical: space.lg },
})
