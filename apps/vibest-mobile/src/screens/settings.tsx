import { useLive } from "@vibest/app-api/context"
import type { Way } from "@vibest/app-api/fleet"
import type { VibestEnvironment } from "@vibest/state/vibest-model"
import Constants from "expo-constants"
import { useRouter } from "expo-router"
import { Linking, StyleSheet, View } from "react-native"

import { computerIcon, computerLook } from "../computer-state.ts"
import { useComputers, useWay } from "../computers.ts"
import { ICONS } from "../icon.tsx"
import { Logo, StatusDot } from "../marks.tsx"
import { changePreferences, type Preferences, showAppearance, usePreferences } from "../preferences.ts"
import { computerHref, CONNECT } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { ICON_ROW_INSET, ListRow, RowIcon, Screen, Section, Segment, Txt } from "../ui.tsx"

const SITE = "https://github.com/vibest-dev/vibest"

const APPEARANCES: readonly { readonly id: Preferences["appearance"]; readonly label: string }[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
]

const WAYS: Readonly<Record<Way, string | undefined>> = {
  direct: undefined,
  through: "Through another environment",
  signed_out: "Phone signed out, connected through another environment",
}

function EnvironmentRow({ environmentId, name, kind, status }: VibestEnvironment) {
  const router = useRouter()
  const { text, tone } = computerLook(status)

  return (
    <ListRow
      chevron
      detail={text}
      label={`${name}, ${text}`}
      leading={<RowIcon name={computerIcon(kind)} />}
      lines={3}
      onPress={() => router.push(computerHref(environmentId))}
      subtitle={WAYS[useWay(environmentId)]}
      title={name}
      trailing={<StatusDot tone={tone} />}
    />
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
            leading={<RowIcon color={theme.tint} name={ICONS.add} />}
            onPress={() => router.push(CONNECT)}
            testID="add-computer"
            title="Add an environment"
          />
        )}
      </Section>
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
          leading={<RowIcon name={demo ? ICONS.leave : ICONS.demo} />}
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
        <ListRow detail={Constants.expoConfig?.version} leading={<RowIcon name={ICONS.info} />} title="Version" />
        <ListRow
          leading={<RowIcon name={ICONS.link} />}
          onPress={() => void Linking.openURL(SITE)}
          title="Vibest on GitHub"
        />
      </Section>
      <View style={styles.foot}>
        <Logo size={40} />
        <Txt kind="small">Vibest</Txt>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  foot: { alignItems: "center", gap: space.sm, paddingVertical: space.lg },
})
