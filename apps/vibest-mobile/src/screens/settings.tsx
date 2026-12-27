import { useLive } from "@vibest/app-api/context"
import Constants from "expo-constants"
import { useRouter } from "expo-router"
import { Linking, StyleSheet, View } from "react-native"

import { computerIcon, computerLook } from "../computer-state.ts"
import { useComputers } from "../computers.ts"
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

export function SettingsScreen() {
  const theme = useTheme()
  const router = useRouter()
  const environments = useLive((state) => state.environments)
  const { demo, list, showDemo, leaveDemo } = useComputers()
  const { appearance } = usePreferences()
  const paired = new Set(list.map(({ id }) => id))

  return (
    <Screen>
      <Section
        footer={demo ? "The demo runs on this phone alone." : undefined}
        inset={ICON_ROW_INSET}
        title="Environments"
      >
        {environments.map(({ environmentId, name, kind, status }) => (
          <ListRow
            chevron
            detail={computerLook(status).text}
            key={environmentId}
            label={`${name}, ${computerLook(status).text}`}
            leading={<RowIcon name={computerIcon(kind)} />}
            onPress={() => router.push(computerHref(environmentId))}
            subtitle={paired.has(environmentId) ? undefined : "Through another environment"}
            title={name}
            trailing={<StatusDot tone={computerLook(status).tone} />}
          />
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
      <Section bare footer="The size of the text follows the system." title="Appearance">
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
          onPress={() => void (demo ? leaveDemo() : showDemo())}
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
        <Txt color={theme.mutedForeground} kind="footnote">
          Vibest
        </Txt>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  foot: { alignItems: "center", gap: space.sm, paddingVertical: space.lg },
})
