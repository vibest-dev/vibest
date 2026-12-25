import { Host, Switch } from "@expo/ui/jetpack-compose"
import { View } from "react-native"

import { useTheme } from "./theme.ts"
import type { ToggleProps } from "./toggle.tsx"

export function Toggle({ label, value, onChange, disabled }: ToggleProps) {
  const theme = useTheme()

  return (
    <View accessibilityLabel={label} accessibilityRole="switch" accessibilityState={{ checked: value, disabled }}>
      <Host matchContents>
        <Switch
          colors={{ checkedTrackColor: theme.tint, checkedThumbColor: theme.onTint }}
          enabled={disabled !== true}
          onCheckedChange={onChange}
          value={value}
        />
      </Host>
    </View>
  )
}
