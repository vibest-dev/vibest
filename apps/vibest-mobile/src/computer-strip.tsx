import { useLive } from "@vibest/app-api/context"
import { useRouter } from "expo-router"
import { ScrollView, StyleSheet } from "react-native"

import { computerIcon, computerLook } from "./computer-state.ts"
import { Icon } from "./icon.tsx"
import { StatusDot } from "./marks.tsx"
import { computerHref } from "./routes.ts"
import { space, useTheme } from "./theme.ts"
import { Chip } from "./ui.tsx"

export function ComputerStrip() {
  const theme = useTheme()
  const router = useRouter()
  const environments = useLive((state) => state.environments)

  if (environments.length < 2) return null

  return (
    <ScrollView
      contentContainerStyle={styles.strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.bleed}
    >
      {environments.map(({ environmentId, name, kind, status }) => (
        <Chip
          key={environmentId}
          label={`${name}, ${computerLook(status).text}`}
          leading={<Icon color={theme.mutedForeground} name={computerIcon(kind)} size={16} />}
          onPress={() => router.push(computerHref(environmentId))}
          trailing={<StatusDot tone={computerLook(status).tone} />}
        >
          {name}
        </Chip>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -space.lg, flexGrow: 0 },
  strip: { gap: space.sm, paddingHorizontal: space.lg, paddingVertical: 1 },
})
