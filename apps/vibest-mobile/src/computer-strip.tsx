import { useLive } from "@vibest/app-api/context"
import type { VibestEnvironment } from "@vibest/state/vibest-model"
import { ScrollView, StyleSheet } from "react-native"

import { computerIcon, computerLook } from "./computer-state.ts"
import { Icon } from "./icon.tsx"
import { useListPlace, useRowLink } from "./list-place.ts"
import { StatusDot } from "./marks.tsx"
import { computerHref } from "./routes.ts"
import { space, useTheme } from "./theme.ts"
import { Chip } from "./ui.tsx"

function ComputerChip({ computer: { environmentId, name, kind, status } }: { computer: VibestEnvironment }) {
  const theme = useTheme()
  const { chosen, onPress } = useRowLink(computerHref(environmentId))

  return (
    <Chip
      label={`${name}, ${computerLook(status).text}`}
      leading={<Icon color={theme.mutedForeground} name={computerIcon(kind)} size={16} />}
      onPress={onPress}
      selected={chosen}
      trailing={<StatusDot tone={computerLook(status).tone} />}
    >
      {name}
    </Chip>
  )
}

export function ComputerStrip() {
  const environments = useLive((state) => state.environments)
  const beside = useListPlace() !== null

  if (environments.length < (beside ? 1 : 2)) return null

  return (
    <ScrollView
      contentContainerStyle={styles.strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.bleed}
    >
      {environments.map((computer) => (
        <ComputerChip computer={computer} key={computer.environmentId} />
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -space.lg, flexGrow: 0 },
  strip: { gap: space.sm, paddingHorizontal: space.lg, paddingVertical: 1 },
})
